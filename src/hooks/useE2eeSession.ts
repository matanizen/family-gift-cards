"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { unsealE2eeVaultItemAction } from "@/app/actions/e2ee";
import type { FamilyMember, HouseholdE2eeMetadata } from "@/lib/auth";
import {
  decryptSealedVaultItemPayload,
  decryptVaultItemPayload,
  encryptVaultItemPayload,
  unlockVaultFromFragmentKey,
  unwrapHouseholdRsaPrivateKey,
  verifyVaultKey,
} from "@/lib/crypto/e2ee-client";
import {
  consumePendingInviteVaultKey,
  loadHouseholdVaultKey,
  saveHouseholdVaultKey,
} from "@/lib/crypto/e2ee-keystore";
import type {
  DocumentMetadata,
  GiftCardMetadata,
  StoreCreditMetadata,
  VaultItem,
} from "@/types/vault";

export interface UseE2eeSessionOptions {
  isLiveMode: boolean;
  isOffline: boolean;
  currentMember: FamilyMember | null;
  e2eeMetadata: HouseholdE2eeMetadata | null;
  initialItems: VaultItem[];
  offlineHydratedRef: MutableRefObject<boolean>;
  markLocalMutation: () => void;
  setItems: Dispatch<SetStateAction<VaultItem[]>>;
}

export function useE2eeSession({
  isLiveMode,
  isOffline,
  currentMember,
  e2eeMetadata,
  initialItems,
  offlineHydratedRef,
  markLocalMutation,
  setItems,
}: UseE2eeSessionOptions) {
  const isE2eeMode = Boolean(
    isLiveMode && currentMember?.encryptionMode === "e2ee" && e2eeMetadata
  );
  const currentHouseholdIdForE2ee = currentMember?.householdId;

  const [e2eeKeyEntry, setE2eeKeyEntry] = useState<{
    householdId: string;
    key: CryptoKey;
  } | null>(null);
  const [e2eeRsaEntry, setE2eeRsaEntry] = useState<{
    householdId: string;
    key: CryptoKey;
  } | null>(null);
  const [e2eeCheckedHouseholdId, setE2eeCheckedHouseholdId] = useState<
    string | null
  >(null);

  const e2eeRsaKeyRef = useRef<{ householdId: string; key: CryptoKey } | null>(
    null
  );
  const unsealingIdsRef = useRef<Set<string>>(new Set());

  const e2eeVaultKey =
    isE2eeMode &&
    currentHouseholdIdForE2ee &&
    e2eeKeyEntry?.householdId === currentHouseholdIdForE2ee
      ? e2eeKeyEntry.key
      : null;
  const e2eeRsaPrivateKey =
    isE2eeMode &&
    currentHouseholdIdForE2ee &&
    e2eeRsaEntry?.householdId === currentHouseholdIdForE2ee
      ? e2eeRsaEntry.key
      : null;
  const e2eeCheckingKeystore =
    isE2eeMode &&
    Boolean(currentHouseholdIdForE2ee) &&
    !e2eeVaultKey &&
    e2eeCheckedHouseholdId !== currentHouseholdIdForE2ee;

  const unlockWithKey = useCallback((householdId: string, key: CryptoKey) => {
    setE2eeKeyEntry({ householdId, key });
    setE2eeCheckedHouseholdId(householdId);
  }, []);

  const lockCurrentDevice = useCallback((householdId: string) => {
    e2eeRsaKeyRef.current = null;
    unsealingIdsRef.current.clear();
    setE2eeKeyEntry(null);
    setE2eeRsaEntry(null);
    setE2eeCheckedHouseholdId(householdId);
  }, []);

  // Auto-unlock E2EE vault from pending `#vk=` invite fragment or IndexedDB keystore
  useEffect(() => {
    if (!isE2eeMode || !currentHouseholdIdForE2ee || !e2eeMetadata) {
      return;
    }

    let cancelled = false;
    const targetHouseholdId = currentHouseholdIdForE2ee;
    const userScope = currentMember?.email;

    const attemptAutoUnlock = async () => {
      try {
        // 1. Check `#vk=` fragment stashed from a WhatsApp E2EE spouse invite
        const pendingKeyB64 = consumePendingInviteVaultKey(targetHouseholdId);
        if (pendingKeyB64) {
          const imported = await unlockVaultFromFragmentKey({
            householdId: targetHouseholdId,
            rawKeyB64Url: pendingKeyB64,
            keyVerifier: e2eeMetadata.keyVerifier,
          });
          await saveHouseholdVaultKey(targetHouseholdId, imported, userScope);
          if (!cancelled) {
            setE2eeKeyEntry({ householdId: targetHouseholdId, key: imported });
            setE2eeCheckedHouseholdId(targetHouseholdId);
          }
          return;
        }

        // 2. Check non-extractable CryptoKey persisted in IndexedDB on this device
        const storedKey = await loadHouseholdVaultKey(
          targetHouseholdId,
          userScope
        );
        if (storedKey) {
          const valid = await verifyVaultKey(
            storedKey,
            e2eeMetadata.keyVerifier,
            targetHouseholdId
          );
          if (valid && !cancelled) {
            setE2eeKeyEntry({ householdId: targetHouseholdId, key: storedKey });
            setE2eeCheckedHouseholdId(targetHouseholdId);
            return;
          }
        }
      } catch {
        // Fall through to VaultLockScreen
      }

      if (!cancelled) {
        setE2eeCheckedHouseholdId(targetHouseholdId);
      }
    };

    void attemptAutoUnlock();
    return () => {
      cancelled = true;
    };
  }, [
    isE2eeMode,
    currentHouseholdIdForE2ee,
    currentMember?.email,
    e2eeMetadata,
  ]);

  // Transparently decrypt all E2EE items in-browser (and auto-unseal any `/api/intake` RSA-sealed items)
  useEffect(() => {
    if (
      !isE2eeMode ||
      !e2eeVaultKey ||
      !currentHouseholdIdForE2ee ||
      !e2eeMetadata
    ) {
      return;
    }

    // Never overwrite a newer IndexedDB offline snapshot with stale cached HTML items
    if (isOffline && offlineHydratedRef.current) {
      return;
    }

    let cancelled = false;

    const decryptAll = async () => {
      let rsaPrivKey: CryptoKey | null =
        e2eeRsaKeyRef.current?.householdId === currentHouseholdIdForE2ee
          ? e2eeRsaKeyRef.current.key
          : null;
      const needsRsa =
        Boolean(e2eeMetadata.wrappedPrivateKey) &&
        initialItems.some(
          (it) =>
            Boolean(it.e2eeSealedKey) ||
            it.attachments.some((att) => Boolean(att.encSealedKey))
        );

      if (needsRsa && !rsaPrivKey && e2eeMetadata.wrappedPrivateKey) {
        try {
          rsaPrivKey = await unwrapHouseholdRsaPrivateKey({
            wrappedPrivateKey: e2eeMetadata.wrappedPrivateKey,
            vaultKey: e2eeVaultKey,
            householdId: currentHouseholdIdForE2ee,
          });
          if (!cancelled) {
            e2eeRsaKeyRef.current = {
              householdId: currentHouseholdIdForE2ee,
              key: rsaPrivKey,
            };
            setE2eeRsaEntry({
              householdId: currentHouseholdIdForE2ee,
              key: rsaPrivKey,
            });
          }
        } catch (err) {
          console.error("[E2EE] Failed unwrapping RSA private key:", err);
        }
      }

      const decryptedList = await Promise.all(
        initialItems.map(async (item): Promise<VaultItem> => {
          if (!item.isE2ee || !item.e2eePayload) {
            return item;
          }

          try {
            const payload =
              item.e2eeSealedKey && rsaPrivKey
                ? await decryptSealedVaultItemPayload({
                    e2eePayload: item.e2eePayload,
                    e2eeSealedKey: item.e2eeSealedKey,
                    rsaPrivateKey: rsaPrivKey,
                    householdId: currentHouseholdIdForE2ee,
                  })
                : await decryptVaultItemPayload(
                    item.e2eePayload,
                    e2eeVaultKey,
                    currentHouseholdIdForE2ee
                  );

            // Re-encrypt sealed `/api/intake` item under shared HVK in background (at most once in flight)
            if (item.e2eeSealedKey && !unsealingIdsRef.current.has(item.id)) {
              unsealingIdsRef.current.add(item.id);
              markLocalMutation();
              void encryptVaultItemPayload(
                {
                  title: payload.title,
                  merchantOrIssuer: payload.merchantOrIssuer,
                  notes: payload.notes,
                  tags: payload.tags,
                  metadata: payload.metadata,
                },
                e2eeVaultKey,
                currentHouseholdIdForE2ee
              )
                .then((reencrypted) =>
                  unsealE2eeVaultItemAction({
                    expectedHouseholdId: currentHouseholdIdForE2ee,
                    id: item.id,
                    e2eePayload: reencrypted,
                  })
                )
                .catch(() => {})
                .finally(() => {
                  unsealingIdsRef.current.delete(item.id);
                });
            }

            const decryptedBase = {
              id: item.id,
              title: payload.title,
              merchantOrIssuer: payload.merchantOrIssuer,
              status: item.status,
              expiresAt: item.expiresAt,
              tags: payload.tags ?? [],
              notes: payload.notes,
              attachments: item.attachments,
              createdByName: item.createdByName,
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
              isE2ee: true,
            };

            if (item.itemType === "gift_card") {
              return {
                ...decryptedBase,
                itemType: "gift_card",
                metadata: payload.metadata as GiftCardMetadata,
              };
            }
            if (item.itemType === "store_credit") {
              return {
                ...decryptedBase,
                itemType: "store_credit",
                metadata: payload.metadata as StoreCreditMetadata,
              };
            }
            return {
              ...decryptedBase,
              itemType: "document",
              metadata: payload.metadata as DocumentMetadata,
            };
          } catch (err) {
            console.error(`[E2EE] Failed decrypting item ${item.id}:`, err);
            return item;
          }
        })
      );

      if (!cancelled && !(isOffline && offlineHydratedRef.current)) {
        setItems(decryptedList);
      }
    };

    void decryptAll();
    return () => {
      cancelled = true;
    };
  }, [
    isE2eeMode,
    e2eeVaultKey,
    currentHouseholdIdForE2ee,
    e2eeMetadata,
    initialItems,
    isOffline,
    offlineHydratedRef,
    markLocalMutation,
    setItems,
  ]);

  return {
    isE2eeMode,
    e2eeVaultKey,
    e2eeRsaPrivateKey,
    e2eeCheckingKeystore,
    unlockWithKey,
    lockCurrentDevice,
  };
}
