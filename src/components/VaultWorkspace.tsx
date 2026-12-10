"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowUpDown,
  Bell,
  FileText,
  Gift,
  Home,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Tag,
  Users,
  WifiOff,
  X,
} from "lucide-react";
import {
  createVaultItemAction,
  deductBalanceAction,
  deleteAttachmentAction,
  deleteVaultItemAction,
  registerAttachmentsAction,
  setBalanceAction,
  toggleUsedAction,
  updateVaultItemAction,
} from "@/app/actions/vault";
import {
  createE2eeVaultItemAction,
  unsealE2eeVaultItemAction,
  updateE2eeVaultItemAction,
} from "@/app/actions/e2ee";
import type { SaveVaultItemPayload } from "@/components/AddItemModal";
import { MobileHeaderMenu } from "@/components/MobileHeaderMenu";
import { SignOutButton } from "@/components/SignOutButton";
import { VaultItemCard } from "@/components/VaultItemCard";
import type {
  FamilyMember,
  HouseholdE2eeMetadata,
  HouseholdSummary,
} from "@/lib/auth";
import {
  decryptSealedVaultItemPayload,
  decryptVaultItemPayload,
  encryptVaultItemPayload,
  unlockVaultFromFragmentKey,
  unwrapHouseholdRsaPrivateKey,
  verifyVaultKey,
} from "@/lib/crypto/e2ee-client";
import {
  clearHouseholdVaultKey,
  consumePendingInviteVaultKey,
  loadHouseholdVaultKey,
  saveHouseholdVaultKey,
} from "@/lib/crypto/e2ee-keystore";
import {
  uploadFilesDirectToSupabase,
  validateClientFiles,
} from "@/lib/direct-upload";
import {
  clearOfflineVaultCache,
  formatSyncClockTime,
  loadOfflineVaultSnapshot,
  saveOfflineVaultSnapshot,
  useOnlineStatus,
} from "@/lib/offline-cache";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  VAULT_SORT_OPTIONS,
  sortVaultItems,
  type VaultSortOption,
} from "@/lib/vault-sort";
import {
  DOCUMENT_CATEGORIES,
  appendBalanceHistory,
  formatMoney,
  getDaysUntilExpiry,
  getLocalTodayIso,
  inferMimeTypeFromName,
  isBalanceItem,
  type BalanceVaultItem,
  type CurrencyCode,
  type DocumentCategory,
  type DocumentMetadata,
  type GiftCardMetadata,
  type StoreCreditMetadata,
  type VaultAttachment,
  type VaultItem,
  type VaultItemType,
} from "@/types/vault";

function ModalLoadingBackdrop() {
  return (
    <div
      aria-busy="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-xs"
    >
      <div className="h-9 w-9 animate-spin rounded-full border-3 border-white/30 border-t-white" />
    </div>
  );
}

async function retryDynamicImport<T>(loader: () => Promise<T>): Promise<T> {
  try {
    return await loader();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 250));
    return loader();
  }
}

const loadItemDetailSheet = () =>
  retryDynamicImport(() =>
    import("@/components/ItemDetailSheet").then((m) => m.ItemDetailSheet)
  );

const loadCashierCodeModal = () =>
  retryDynamicImport(() =>
    import("@/components/CashierCodeModal").then((m) => m.CashierCodeModal)
  );

const loadExpiryRemindersModal = () =>
  retryDynamicImport(() =>
    import("@/components/ExpiryRemindersModal").then(
      (m) => m.ExpiryRemindersModal
    )
  );

const loadVaultSettingsModal = () =>
  retryDynamicImport(() =>
    import("@/components/VaultSettingsModal").then((m) => m.VaultSettingsModal)
  );

// Lazy-load heavy modals on demand so initial mobile PWA load stays ultra-fast
const AddItemModal = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/AddItemModal").then((m) => m.AddItemModal)
    ),
  { ssr: false, loading: ModalLoadingBackdrop }
);
const ItemDetailSheet = dynamic(loadItemDetailSheet, {
  ssr: false,
  loading: ModalLoadingBackdrop,
});
const CashierCodeModal = dynamic(loadCashierCodeModal, {
  ssr: false,
  loading: ModalLoadingBackdrop,
});
const ExpiryRemindersModal = dynamic(loadExpiryRemindersModal, {
  ssr: false,
  loading: ModalLoadingBackdrop,
});
const FamilyMembersModal = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/FamilyMembersModal").then(
        (m) => m.FamilyMembersModal
      )
    ),
  { ssr: false, loading: ModalLoadingBackdrop }
);
const IosShortcutModal = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/IosShortcutModal").then((m) => m.IosShortcutModal)
    ),
  { ssr: false, loading: ModalLoadingBackdrop }
);
const VaultSettingsModal = dynamic(loadVaultSettingsModal, {
  ssr: false,
  loading: ModalLoadingBackdrop,
});
const VaultLockScreen = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/VaultLockScreen").then((m) => m.VaultLockScreen)
    ),
  { ssr: false }
);
const E2eeUpgradeWizardModal = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/E2eeUpgradeWizardModal").then(
        (m) => m.E2eeUpgradeWizardModal
      )
    ),
  { ssr: false, loading: ModalLoadingBackdrop }
);

function createLocalId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function revokeDemoBlobUrls(attachments: VaultAttachment[]) {
  for (const att of attachments) {
    if (att.previewUrl?.startsWith("blob:")) {
      URL.revokeObjectURL(att.previewUrl);
    }
  }
}

type NavTab = "home" | "vouchers" | "documents";
type VoucherFilter = "all" | "gift_card" | "store_credit" | "used";

interface VaultWorkspaceProps {
  initialItems: VaultItem[];
  isLiveMode?: boolean;
  currentMember?: FamilyMember | null;
  households?: HouseholdSummary[];
  e2eeMetadata?: HouseholdE2eeMetadata | null;
  initialFamilyMembers?: FamilyMember[];
}

/**
 * Subscribe to document visibility changes so `todayIso` refreshes if an iOS
 * standalone PWA stays suspended in memory past midnight.
 */
function subscribeToday(onStoreChange: () => void) {
  const handleVisibility = () => {
    if (document.visibilityState === "visible") onStoreChange();
  };
  document.addEventListener("visibilitychange", handleVisibility);
  return () => {
    document.removeEventListener("visibilitychange", handleVisibility);
  };
}

const getServerTodaySnapshot = () => null;

export function VaultWorkspace({
  initialItems,
  isLiveMode = false,
  currentMember = null,
  households = [],
  e2eeMetadata = null,
  initialFamilyMembers = [],
}: VaultWorkspaceProps) {
  const router = useRouter();
  const isOnline = useOnlineStatus();
  const isOffline = !isOnline;
  const ownerKey =
    isLiveMode && currentMember?.email
      ? `live:${currentMember.householdId}:${currentMember.email}`
      : "demo";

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
  const [isE2eeUpgradeOpen, setIsE2eeUpgradeOpen] = useState(false);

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

  const [items, setItems] = useState<VaultItem[]>(initialItems);
  const [prevInitialItems, setPrevInitialItems] =
    useState<VaultItem[]>(initialItems);
  const offlineHydratedRef = useRef(false);
  const e2eeRsaKeyRef = useRef<{ householdId: string; key: CryptoKey } | null>(
    null
  );
  const unsealingIdsRef = useRef<Set<string>>(new Set());
  const lastLocalMutationAtRef = useRef<number>(0);

  const markLocalMutation = useCallback(() => {
    lastLocalMutationAtRef.current = new Date().getTime();
  }, []);

  if (prevInitialItems !== initialItems) {
    setPrevInitialItems(initialItems);
    if (!isE2eeMode && !isOffline) {
      setItems(initialItems);
    }
  }

  const [familyMembers, setFamilyMembers] =
    useState<FamilyMember[]>(initialFamilyMembers);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [offlineReady, setOfflineReady] = useState(false);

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
  }, [isE2eeMode, currentHouseholdIdForE2ee, currentMember?.email, e2eeMetadata]);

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
    markLocalMutation,
  ]);

  const prevInitialMembersRef = useRef(initialFamilyMembers);
  useEffect(() => {
    if (prevInitialMembersRef.current !== initialFamilyMembers) {
      prevInitialMembersRef.current = initialFamilyMembers;
      setFamilyMembers(initialFamilyMembers);
    }
  }, [initialFamilyMembers]);

  // Register Service Worker for every user (enables Offline Checkout Mode even
  // without Web Push) and warm checkout-critical chunks during idle time.
  useEffect(() => {
    if (!isOnline || typeof window === "undefined") return;
    let cancelled = false;

    const collectStaticAssets = (): string[] => {
      const urls = new Set<string>();
      document
        .querySelectorAll<HTMLScriptElement | HTMLLinkElement>(
          'script[src], link[rel="stylesheet"][href]'
        )
        .forEach((el) => {
          const raw =
            el instanceof HTMLScriptElement ? el.src : el.href;
          if (raw && raw.includes("/_next/static/")) {
            urls.add(raw);
          }
        });
      return Array.from(urls);
    };

    const postWarmShell = (worker: ServiceWorker | null, assetUrls: string[]) =>
      new Promise<void>((resolve) => {
        if (!worker) {
          resolve();
          return;
        }
        const channel = new MessageChannel();
        const timeout = window.setTimeout(resolve, 4000);
        channel.port1.onmessage = () => {
          window.clearTimeout(timeout);
          resolve();
        };
        worker.postMessage(
          { type: "WARM_APP_SHELL", assetUrls, forceRefreshShell: true },
          [channel.port2]
        );
      });

    const warmServiceWorker = async () => {
      if (!("serviceWorker" in navigator)) return;
      try {
        await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
          updateViaCache: "none",
        });
        const reg = await navigator.serviceWorker.ready;
        if (cancelled) return;

        // Wait briefly for clients.claim() so subsequent dynamic chunk imports
        // flow directly through the SW fetch handler and land in STATIC_CACHE.
        if (!navigator.serviceWorker.controller) {
          await new Promise<void>((resolve) => {
            const onChange = () => {
              navigator.serviceWorker.removeEventListener(
                "controllerchange",
                onChange
              );
              resolve();
            };
            navigator.serviceWorker.addEventListener(
              "controllerchange",
              onChange
            );
            window.setTimeout(() => {
              navigator.serviceWorker.removeEventListener(
                "controllerchange",
                onChange
              );
              resolve();
            }, 2000);
          });
        }
        if (cancelled) return;

        // Preload offline-capable chunks using the exact next/dynamic loaders
        // so Cashier Barcode/QR, Detail Sheet, Settings/Backup, and Reminders
        // work offline even if never opened while online.
        await Promise.allSettled([
          loadCashierCodeModal(),
          loadItemDetailSheet(),
          loadVaultSettingsModal(),
          loadExpiryRemindersModal(),
        ]);
        if (cancelled) return;

        await postWarmShell(reg.active, collectStaticAssets());
        if (!cancelled) {
          setOfflineReady(true);
        }
      } catch {
        // Best-effort offline preparation
      }
    };

    const timer = window.setTimeout(() => {
      void warmServiceWorker();
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOnline]);

  // Persist sanitized vault items to IndexedDB whenever genuinely online so
  // offline reloads always recover the latest codes, PINs, and balances.
  // In Zero-Knowledge E2EE mode, snapshots are AES-256-GCM encrypted with `e2eeVaultKey`.
  useEffect(() => {
    if (!isOnline || (typeof navigator !== "undefined" && !navigator.onLine)) {
      return;
    }
    if (
      isE2eeMode &&
      (!e2eeVaultKey || items.some((it) => Boolean(it.e2eePayload)))
    ) {
      return;
    }
    let cancelled = false;
    void saveOfflineVaultSnapshot(ownerKey, items, {
      isE2eeMode,
      e2eeVaultKey,
    }).then((savedAt) => {
      if (!cancelled && savedAt) {
        setLastSyncedAt(savedAt);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOnline, isE2eeMode, e2eeVaultKey, ownerKey, items]);

  // When offline (e.g. cold-opening cached PWA shell in a zero-signal mall),
  // hydrate items from the latest IndexedDB snapshot instead of stale HTML.
  const wasOfflineRef = useRef(false);
  useEffect(() => {
    const actuallyOffline =
      isOffline || (typeof navigator !== "undefined" && !navigator.onLine);
    if (actuallyOffline) {
      wasOfflineRef.current = true;
      if (isE2eeMode && !e2eeVaultKey) {
        return;
      }
      let cancelled = false;
      void loadOfflineVaultSnapshot(ownerKey, {
        isE2eeMode,
        e2eeVaultKey,
      }).then((snapshot) => {
        if (!cancelled && snapshot) {
          offlineHydratedRef.current = true;
          setItems(snapshot.items);
          setLastSyncedAt(snapshot.savedAt);
        }
      });
      return () => {
        cancelled = true;
      };
    }

    offlineHydratedRef.current = false;
    if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      if (isLiveMode) {
        router.refresh();
      }
    }
  }, [isOffline, isLiveMode, isE2eeMode, e2eeVaultKey, ownerKey, router]);

  // React 19 + Next.js 16 pattern: return null during static prerender, then
  // seamlessly read the user's real local calendar date on the client.
  const todayIso = useSyncExternalStore(
    subscribeToday,
    getLocalTodayIso,
    getServerTodaySnapshot
  );

  const [activeTab, setActiveTab] = useState<NavTab>("home");
  const [tabTransitionDir, setTabTransitionDir] = useState<
    "forward" | "backward" | "none"
  >("none");
  const [searchQuery, setSearchQuery] = useState("");
  const [voucherFilter, setVoucherFilter] = useState<VoucherFilter>("all");
  const [docCategoryFilter, setDocCategoryFilter] = useState<
    DocumentCategory | "הכל"
  >("הכל");
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<VaultSortOption>("newest");
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [cashierItemId, setCashierItemId] = useState<string | null>(null);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<VaultItem | null>(null);
  const [isExpiryOpen, setIsExpiryOpen] = useState(false);
  const [isMembersOpen, setIsMembersOpen] = useState(false);
  const [isShortcutOpen, setIsShortcutOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const refreshTimerRef = useRef<number | null>(null);
  const lastHiddenAtRef = useRef<number>(0);
  const isFormOpenRef = useRef<boolean>(false);
  const realtimeStatusRef = useRef<string>("INIT");
  const realtimeRetryAttemptRef = useRef<number>(0);
  const [realtimeReconnectTick, setRealtimeReconnectTick] = useState(0);

  useEffect(() => {
    isFormOpenRef.current = isAddOpen || Boolean(editingItem);
  }, [isAddOpen, editingItem]);

  const showToast = useCallback((message: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(message);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  // Auto-sync when iPhone PWA resumes from background (>=5s away or dropped Realtime socket)
  // or returns from iOS Safari bfcache (`pageshow`).
  useEffect(() => {
    if (!isLiveMode || !isOnline || typeof document === "undefined") return;

    const handleResume = (forceRefresh = false) => {
      if (isFormOpenRef.current) return;
      const hiddenMs =
        lastHiddenAtRef.current > 0
          ? new Date().getTime() - lastHiddenAtRef.current
          : 0;
      const socketDisconnected = realtimeStatusRef.current !== "SUBSCRIBED";

      if (forceRefresh || hiddenMs >= 5_000 || socketDisconnected) {
        lastHiddenAtRef.current = 0;
        router.refresh();
      }
      if (socketDisconnected) {
        realtimeRetryAttemptRef.current = 0;
        setRealtimeReconnectTick((t) => t + 1);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        lastHiddenAtRef.current = new Date().getTime();
        return;
      }
      if (document.visibilityState === "visible") {
        handleResume(false);
      }
    };

    const handlePageShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        handleResume(true);
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [isLiveMode, isOnline, router]);

  // Lightweight Supabase Realtime sync with bounded exponential backoff reconnect
  // so edits/spends/deletes on a partner's phone stay live even after iOS suspension.
  const activeHouseholdId = currentMember?.householdId;
  useEffect(() => {
    if (!isLiveMode || !isOnline || !activeHouseholdId) {
      realtimeStatusRef.current = "OFFLINE";
      return;
    }

    let cancelled = false;
    let debounceTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let supabase: ReturnType<typeof createSupabaseBrowserClient> | null = null;
    try {
      supabase = createSupabaseBrowserClient();
    } catch {
      return;
    }

    realtimeStatusRef.current = "CONNECTING";

    const scheduleRemoteRefresh = () => {
      if (new Date().getTime() - lastLocalMutationAtRef.current < 2500) {
        return;
      }
      if (isFormOpenRef.current) return;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        if (isFormOpenRef.current) return;
        router.refresh();
        showToast("הכספת עודכנה ממכשיר אחר");
      }, 600);
    };

    const scheduleReconnect = () => {
      if (cancelled || reconnectTimer !== null) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      if (realtimeRetryAttemptRef.current >= 5) return;
      const attempt = realtimeRetryAttemptRef.current;
      realtimeRetryAttemptRef.current += 1;
      const delayMs = Math.min(30_000, 2_000 * Math.pow(2, attempt));
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        if (!cancelled) {
          setRealtimeReconnectTick((t) => t + 1);
        }
      }, delayMs);
    };

    const householdFilter = `household_id=eq.${activeHouseholdId}`;
    const channel = supabase
      .channel(`family-vault-live-${activeHouseholdId}-${realtimeReconnectTick}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "vault_items",
          filter: householdFilter,
        },
        scheduleRemoteRefresh
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "item_attachments",
          filter: householdFilter,
        },
        scheduleRemoteRefresh
      )
      .subscribe((status) => {
        if (cancelled) return;
        realtimeStatusRef.current = status;
        if (status === "SUBSCRIBED") {
          realtimeRetryAttemptRef.current = 0;
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          scheduleReconnect();
        }
      });

    return () => {
      cancelled = true;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      void supabase?.removeChannel(channel);
    };
  }, [
    activeHouseholdId,
    isLiveMode,
    isOnline,
    realtimeReconnectTick,
    router,
    showToast,
  ]);

  const handleManualRefresh = useCallback(() => {
    if (!isLiveMode) return;
    if (isOffline) {
      showToast("אין חיבור לאינטרנט — הסנכרון יתבצע אוטומטית כשיחזור החיבור");
      return;
    }
    setIsRefreshing(true);
    router.refresh();
    showToast("מסנכרן נתונים מהענן...");
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
    }
    refreshTimerRef.current = window.setTimeout(() => {
      setIsRefreshing(false);
      refreshTimerRef.current = null;
    }, 900);
  }, [isLiveMode, isOffline, router, showToast]);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const selectedItem = useMemo(
    () => items.find((item) => item.id === selectedItemId) ?? null,
    [items, selectedItemId]
  );

  const cashierItem = useMemo(() => {
    if (!cashierItemId) return null;
    const found = items.find((item) => item.id === cashierItemId);
    if (!found || !isBalanceItem(found) || !found.metadata.cardCode) return null;
    return found;
  }, [items, cashierItemId]);

  // Merge default document categories with any user-defined custom categories present in items
  const allDocumentCategories = useMemo(() => {
    const list: string[] = [...DOCUMENT_CATEGORIES];
    const seen = new Set(list.map((c) => c.toLowerCase()));
    for (const item of items) {
      if (item.itemType !== "document") continue;
      const cat = item.metadata.documentCategory?.trim();
      if (!cat) continue;
      const key = cat.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(cat);
      }
    }
    return list;
  }, [items]);

  // Unique tags across the whole vault, ordered by frequency (for AddItemModal quick-pick)
  const allTags = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const item of items) {
      for (const tag of item.tags) {
        const key = tag.toLowerCase();
        const prev = counts.get(key);
        if (prev) prev.count += 1;
        else counts.set(key, { label: tag, count: 1 });
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "he"))
      .map((entry) => entry.label);
  }, [items]);

  // Aggregate summary metrics for the Family Wallet Hero
  const summary = useMemo(() => {
    const totalsByCurrency: Record<CurrencyCode, number> = {
      ILS: 0,
      USD: 0,
      EUR: 0,
    };
    let activeVouchersCount = 0;
    let documentsCount = 0;
    const expiringSoon: VaultItem[] = [];
    const expiredActive: VaultItem[] = [];
    const expiringVouchersSoon: VaultItem[] = [];

    for (const item of items) {
      // Skip undecryptable E2EE items so they never distort active counts or totals
      if (item.isE2ee && item.e2eePayload) continue;
      const days = getDaysUntilExpiry(item.expiresAt, todayIso);
      const isExpired =
        item.status === "expired" || (days !== null && days < 0);

      if (item.itemType === "document") {
        if (item.status === "active") documentsCount += 1;
      } else if (item.status === "active" && !isExpired) {
        activeVouchersCount += 1;
        totalsByCurrency[item.metadata.currency] +=
          item.metadata.remainingBalance;
      }

      if (item.status === "active") {
        if (isExpired) {
          expiredActive.push(item);
        } else if (days !== null && days >= 0 && days <= 30) {
          expiringSoon.push(item);
          if (isBalanceItem(item)) {
            expiringVouchersSoon.push(item);
          }
        }
      }
    }

    expiringSoon.sort((a, b) =>
      (a.expiresAt ?? "9999").localeCompare(b.expiresAt ?? "9999")
    );

    const secondaryCurrencies = (["USD", "EUR"] as CurrencyCode[]).filter(
      (c) => totalsByCurrency[c] > 0
    );

    return {
      totalBalanceIls: totalsByCurrency.ILS,
      totalsByCurrency,
      secondaryCurrencies,
      activeVouchersCount,
      documentsCount,
      expiringSoon,
      expiringVouchersSoon,
      expiredActive,
    };
  }, [items, todayIso]);

  // Auto-recover if the last document under a custom category was deleted or recategorized
  const effectiveDocCategoryFilter = useMemo(() => {
    if (docCategoryFilter === "הכל") return "הכל";
    const key = docCategoryFilter.toLowerCase();
    return allDocumentCategories.some((c) => c.toLowerCase() === key)
      ? docCategoryFilter
      : "הכל";
  }, [allDocumentCategories, docCategoryFilter]);

  // Base tab-scoped items (before tag filtering), used to populate relevant tag pills
  const tabScopedItems = useMemo(() => {
    return items.filter((item) => {
      if (activeTab === "home") {
        return item.status === "active";
      }
      if (activeTab === "vouchers") {
        if (!isBalanceItem(item)) return false;
        if (voucherFilter === "used") {
          return item.status === "used";
        }
        if (item.status === "used" || item.status === "archived") {
          return false;
        }
        if (voucherFilter !== "all" && item.itemType !== voucherFilter) {
          return false;
        }
        return true;
      }
      if (item.itemType !== "document") return false;
      if (
        effectiveDocCategoryFilter !== "הכל" &&
        item.metadata.documentCategory.toLowerCase() !==
          effectiveDocCategoryFilter.toLowerCase()
      ) {
        return false;
      }
      return true;
    });
  }, [items, activeTab, voucherFilter, effectiveDocCategoryFilter]);

  const tabScopedTags = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const item of tabScopedItems) {
      for (const tag of item.tags) {
        const key = tag.toLowerCase();
        const prev = counts.get(key);
        if (prev) prev.count += 1;
        else counts.set(key, { label: tag, count: 1 });
      }
    }
    if (activeTagFilter && !counts.has(activeTagFilter.toLowerCase())) {
      counts.set(activeTagFilter.toLowerCase(), {
        label: activeTagFilter,
        count: 0,
      });
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "he"))
      .map((entry) => entry.label);
  }, [tabScopedItems, activeTagFilter]);

  const effectiveSortBy: VaultSortOption =
    activeTab === "documents" && !searchQuery && sortBy === "balance_desc"
      ? "newest"
      : sortBy;

  // Filtered & sorted list based on active navigation tab, sub-filters, tag filter, and global search
  const visibleItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const tagFilterKey = activeTagFilter?.toLowerCase() ?? null;
    const pool = query ? items : tabScopedItems;

    const filtered = pool.filter((item) => {
      if (
        tagFilterKey &&
        !item.tags.some((t) => t.toLowerCase() === tagFilterKey)
      ) {
        return false;
      }

      if (!query) return true;

      const extraFields =
        item.itemType === "document"
          ? [
              item.metadata.documentCategory,
              item.metadata.ownerName ?? "",
              item.metadata.referenceNumber ?? "",
            ]
          : item.itemType === "store_credit"
            ? [
                item.metadata.cardCode ?? "",
                item.metadata.branch ?? "",
                item.metadata.receiptNumber ?? "",
              ]
            : [item.metadata.cardCode ?? ""];

      const searchable = [
        item.title,
        item.merchantOrIssuer,
        item.notes ?? "",
        ...item.tags,
        ...extraFields,
      ]
        .join(" ")
        .toLowerCase();

      return searchable.includes(query);
    });

    return sortVaultItems(filtered, effectiveSortBy);
  }, [items, tabScopedItems, activeTagFilter, searchQuery, effectiveSortBy]);

  const handleCopyCode = useCallback(
    async (id: string, value: string) => {
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(value);
          copied = true;
        }
      } catch {
        // Fallback below
      }

      if (!copied && typeof document !== "undefined") {
        try {
          const textarea = document.createElement("textarea");
          textarea.value = value;
          textarea.setAttribute("readonly", "");
          textarea.style.position = "fixed";
          textarea.style.opacity = "0";
          document.body.appendChild(textarea);
          textarea.select();
          copied = document.execCommand("copy");
          document.body.removeChild(textarea);
        } catch {
          copied = false;
        }
      }

      if (copied) {
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        setCopiedId(id);
        showToast("הקוד הועתק ללוח");
        copyTimerRef.current = window.setTimeout(() => {
          setCopiedId(null);
          copyTimerRef.current = null;
        }, 1800);
      } else {
        showToast("לא ניתן להעתיק אוטומטית בדפדפן זה");
      }
    },
    [showToast]
  );

  const actorName = currentMember?.displayName ?? "מתן";

  /**
   * Targeted single-item Optimistic UI for balance deduction: updates UI in 0ms,
   * syncs to Supabase in background, and rolls back ONLY the affected item on error
   * so concurrent mutations on other items are never clobbered.
   */
  const handleDeductBalance = async (
    id: string,
    amountSpent: number,
    note?: string
  ): Promise<{ error?: string } | void> => {
    const previousItem = items.find((item) => item.id === id);
    if (!previousItem || !isBalanceItem(previousItem)) return;
    const nowIso = new Date().toISOString();

    const currentBalance = previousItem.metadata.remainingBalance;
    const nextBalance = Math.max(
      0,
      Number((currentBalance - amountSpent).toFixed(2))
    );
    const nextStatus: "active" | "used" =
      nextBalance === 0 ? "used" : "active";
    const nextHistory = appendBalanceHistory(
      previousItem.metadata.balanceHistory,
      {
        id: createLocalId("bh-local"),
        timestamp: nowIso,
        type: "deduct",
        previousBalance: currentBalance,
        newBalance: nextBalance,
        delta: Number((nextBalance - currentBalance).toFixed(2)),
        note: note?.trim() || undefined,
        actorName,
      }
    );
    const optimisticNext: VaultItem = {
      ...previousItem,
      status: nextStatus,
      metadata: {
        ...previousItem.metadata,
        remainingBalance: nextBalance,
        lastBalanceCheckAt: nowIso,
        balanceHistory: nextHistory,
        ...(nextStatus === "used" ? { previousBalance: currentBalance } : {}),
      },
    } as VaultItem;

    setItems((prev) =>
      prev.map((item) => (item.id === id ? optimisticNext : item))
    );

    if (!isLiveMode) {
      showToast("היתרה עודכנה");
      return;
    }

    markLocalMutation();
    try {
      if (isE2eeMode && e2eeVaultKey && activeHouseholdId) {
        const e2eePayload = await encryptVaultItemPayload(
          optimisticNext,
          e2eeVaultKey,
          activeHouseholdId
        );
        const res = await updateE2eeVaultItemAction({
          expectedHouseholdId: activeHouseholdId,
          expectedUpdatedAt: previousItem.updatedAt,
          id,
          status: nextStatus,
          e2eePayload,
        });
        if (res.error) {
          setItems((prev) =>
            prev.map((item) => (item.id === id ? previousItem : item))
          );
          if (res.error.includes("ממכשיר אחר")) router.refresh();
          showToast(res.error);
          return { error: res.error };
        }
        if (res.item?.updatedAt) {
          setItems((prev) =>
            prev.map((item) =>
              item.id === id ? { ...item, updatedAt: res.item?.updatedAt } : item
            )
          );
        }
        showToast("היתרה עודכנה והוצפנה בענן");
        return;
      }

      const res = await deductBalanceAction(
        id,
        amountSpent,
        note,
        activeHouseholdId,
        previousItem.updatedAt
      );
      if (res.error) {
        setItems((prev) =>
          prev.map((item) => (item.id === id ? previousItem : item))
        );
        if (res.error.includes("ממכשיר אחר")) router.refresh();
        showToast(res.error);
        return { error: res.error };
      }

      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== id || !isBalanceItem(item)) return item;
          return {
            ...item,
            status: res.status ?? item.status,
            updatedAt: res.updatedAt ?? item.updatedAt,
            metadata: {
              ...item.metadata,
              remainingBalance:
                res.remainingBalance ?? item.metadata.remainingBalance,
              balanceHistory: res.balanceHistory ?? item.metadata.balanceHistory,
              lastBalanceCheckAt:
                res.lastBalanceCheckAt ?? item.metadata.lastBalanceCheckAt,
            },
          };
        })
      );
      showToast("היתרה עודכנה ונשמרה בענן");
    } catch {
      setItems((prev) =>
        prev.map((item) => (item.id === id ? previousItem : item))
      );
      const errMsg = "שגיאת תקשורת בעדכון היתרה. בדוק חיבור לאינטרנט ונסה שוב.";
      showToast(errMsg);
      return { error: errMsg };
    }
  };

  /**
   * Targeted single-item Optimistic UI for direct balance update or AI balance sync.
   */
  const handleSetBalance = async (
    id: string,
    newBalance: number,
    options?: { note?: string; source?: "set" | "ai_sync" }
  ): Promise<{ error?: string } | void> => {
    const previousItem = items.find((item) => item.id === id);
    if (!previousItem || !isBalanceItem(previousItem)) return;
    const nowIso = new Date().toISOString();
    const safeBalance = Number(Math.max(0, newBalance).toFixed(2));
    const entryType = options?.source === "ai_sync" ? "ai_sync" : "set";

    const currentBalance = previousItem.metadata.remainingBalance;
    const nextOriginal = Number(
      Math.max(previousItem.metadata.originalAmount, safeBalance).toFixed(2)
    );
    const nextStatus: "active" | "used" =
      safeBalance === 0 ? "used" : "active";
    const nextHistory = appendBalanceHistory(
      previousItem.metadata.balanceHistory,
      {
        id: createLocalId("bh-local"),
        timestamp: nowIso,
        type: entryType,
        previousBalance: currentBalance,
        newBalance: safeBalance,
        delta: Number((safeBalance - currentBalance).toFixed(2)),
        note: options?.note?.trim() || undefined,
        actorName,
      }
    );
    const optimisticNext: VaultItem = {
      ...previousItem,
      status: nextStatus,
      metadata: {
        ...previousItem.metadata,
        originalAmount: nextOriginal,
        remainingBalance: safeBalance,
        previousBalance:
          nextStatus === "used" && currentBalance > 0
            ? currentBalance
            : undefined,
        lastBalanceCheckAt: nowIso,
        balanceHistory: nextHistory,
      },
    } as VaultItem;

    setItems((prev) =>
      prev.map((item) => (item.id === id ? optimisticNext : item))
    );

    if (!isLiveMode) {
      showToast(
        entryType === "ai_sync"
          ? "היתרה סונכרנה בהצלחה"
          : "היתרה עודכנה בהצלחה"
      );
      return;
    }

    markLocalMutation();
    try {
      if (isE2eeMode && e2eeVaultKey && activeHouseholdId) {
        const e2eePayload = await encryptVaultItemPayload(
          optimisticNext,
          e2eeVaultKey,
          activeHouseholdId
        );
        const res = await updateE2eeVaultItemAction({
          expectedHouseholdId: activeHouseholdId,
          expectedUpdatedAt: previousItem.updatedAt,
          id,
          status: nextStatus,
          e2eePayload,
        });
        if (res.error) {
          setItems((prev) =>
            prev.map((item) => (item.id === id ? previousItem : item))
          );
          if (res.error.includes("ממכשיר אחר")) router.refresh();
          showToast(res.error);
          return { error: res.error };
        }
        if (res.item?.updatedAt) {
          setItems((prev) =>
            prev.map((item) =>
              item.id === id ? { ...item, updatedAt: res.item?.updatedAt } : item
            )
          );
        }
        showToast(
          entryType === "ai_sync"
            ? "היתרה סונכרנה והוצפנה בענן"
            : "היתרה עודכנה והוצפנה בענן"
        );
        return;
      }

      const res = await setBalanceAction(id, safeBalance, {
        ...options,
        expectedHouseholdId: activeHouseholdId,
        expectedUpdatedAt: previousItem.updatedAt,
      });
      if (res.error) {
        setItems((prev) =>
          prev.map((item) => (item.id === id ? previousItem : item))
        );
        if (res.error.includes("ממכשיר אחר")) router.refresh();
        showToast(res.error);
        return { error: res.error };
      }

      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== id || !isBalanceItem(item)) return item;
          return {
            ...item,
            status: res.status ?? item.status,
            updatedAt: res.updatedAt ?? item.updatedAt,
            metadata: {
              ...item.metadata,
              originalAmount:
                res.originalAmount ?? item.metadata.originalAmount,
              remainingBalance:
                res.remainingBalance ?? item.metadata.remainingBalance,
              balanceHistory:
                res.balanceHistory ?? item.metadata.balanceHistory,
              lastBalanceCheckAt:
                res.lastBalanceCheckAt ?? item.metadata.lastBalanceCheckAt,
            },
          };
        })
      );
      showToast(
        entryType === "ai_sync"
          ? "היתרה סונכרנה ונשמרה בענן"
          : "היתרה עודכנה ונשמרה בענן"
      );
    } catch {
      setItems((prev) =>
        prev.map((item) => (item.id === id ? previousItem : item))
      );
      const errMsg = "שגיאת תקשורת בעדכון היתרה. בדוק חיבור לאינטרנט ונסה שוב.";
      showToast(errMsg);
      return { error: errMsg };
    }
  };

  /**
   * Targeted single-item Optimistic UI for marking used / reactivating, preserving
   * exact prior partial balance (`previousBalance`) so undo never wipes redemptions.
   */
  const handleToggleUsed = async (
    id: string
  ): Promise<{ error?: string } | void> => {
    const previousItem = items.find((item) => item.id === id);
    if (!previousItem || !isBalanceItem(previousItem)) return;
    const nowIso = new Date().toISOString();

    const nextUsed = previousItem.status !== "used";
    const currentBalance = previousItem.metadata.remainingBalance;
    const restoredBalance =
      previousItem.metadata.previousBalance &&
      previousItem.metadata.previousBalance > 0
        ? previousItem.metadata.previousBalance
        : previousItem.metadata.originalAmount;

    const nextBalance = nextUsed
      ? 0
      : currentBalance > 0
        ? currentBalance
        : restoredBalance;

    const nextHistory = appendBalanceHistory(
      previousItem.metadata.balanceHistory,
      {
        id: createLocalId("bh-local"),
        timestamp: nowIso,
        type: nextUsed ? "mark_used" : "reactivate",
        previousBalance: currentBalance,
        newBalance: nextBalance,
        delta: Number((nextBalance - currentBalance).toFixed(2)),
        actorName,
      }
    );

    const nextStatus: "active" | "used" = nextUsed ? "used" : "active";
    const optimisticNext: VaultItem = {
      ...previousItem,
      status: nextStatus,
      metadata: {
        ...previousItem.metadata,
        remainingBalance: nextBalance,
        lastBalanceCheckAt: nowIso,
        balanceHistory: nextHistory,
        previousBalance: nextUsed
          ? currentBalance > 0
            ? currentBalance
            : restoredBalance
          : undefined,
      },
    } as VaultItem;

    setItems((prev) =>
      prev.map((item) => (item.id === id ? optimisticNext : item))
    );

    if (!isLiveMode) {
      showToast("הסטטוס עודכן");
      return;
    }

    markLocalMutation();
    try {
      if (isE2eeMode && e2eeVaultKey && activeHouseholdId) {
        const e2eePayload = await encryptVaultItemPayload(
          optimisticNext,
          e2eeVaultKey,
          activeHouseholdId
        );
        const res = await updateE2eeVaultItemAction({
          expectedHouseholdId: activeHouseholdId,
          expectedUpdatedAt: previousItem.updatedAt,
          id,
          status: nextStatus,
          e2eePayload,
        });
        if (res.error) {
          setItems((prev) =>
            prev.map((item) => (item.id === id ? previousItem : item))
          );
          if (res.error.includes("ממכשיר אחר")) router.refresh();
          showToast(res.error);
          return { error: res.error };
        }
        if (res.item?.updatedAt) {
          setItems((prev) =>
            prev.map((item) =>
              item.id === id ? { ...item, updatedAt: res.item?.updatedAt } : item
            )
          );
        }
        showToast("הסטטוס עודכן והוצפן בענן");
        return;
      }

      const res = await toggleUsedAction(id, activeHouseholdId, {
        expectedUpdatedAt: previousItem.updatedAt,
        targetStatus: nextStatus,
      });
      if (res.error) {
        setItems((prev) =>
          prev.map((item) => (item.id === id ? previousItem : item))
        );
        if (res.error.includes("ממכשיר אחר")) router.refresh();
        showToast(res.error);
        return { error: res.error };
      }

      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== id || !isBalanceItem(item)) return item;
          return {
            ...item,
            status: res.status ?? item.status,
            updatedAt: res.updatedAt ?? item.updatedAt,
            metadata: {
              ...item.metadata,
              remainingBalance:
                res.remainingBalance ?? item.metadata.remainingBalance,
              previousBalance: res.previousBalance,
              balanceHistory:
                res.balanceHistory ?? item.metadata.balanceHistory,
              lastBalanceCheckAt:
                res.lastBalanceCheckAt ?? item.metadata.lastBalanceCheckAt,
            },
          };
        })
      );
      showToast("הסטטוס עודכן ונשמר בענן");
    } catch {
      setItems((prev) =>
        prev.map((item) => (item.id === id ? previousItem : item))
      );
      const errMsg = "שגיאת תקשורת בעדכון הסטטוס. נסה שוב.";
      showToast(errMsg);
      return { error: errMsg };
    }
  };

  const handleDelete = async (
    id: string
  ): Promise<{ error?: string } | void> => {
    const previousIndex = items.findIndex((item) => item.id === id);
    const previousItem = previousIndex >= 0 ? items[previousIndex] : null;
    if (!previousItem) return;

    setItems((prev) => prev.filter((item) => item.id !== id));
    setSelectedItemId((prev) => (prev === id ? null : prev));
    setCashierItemId((prev) => (prev === id ? null : prev));

    if (!isLiveMode) {
      revokeDemoBlobUrls(previousItem.attachments);
      showToast("הפריט הוסר");
      return;
    }

    const restoreDeletedItem = () => {
      setItems((prev) => {
        if (prev.some((i) => i.id === previousItem.id)) return prev;
        const copy = [...prev];
        copy.splice(Math.min(previousIndex, copy.length), 0, previousItem);
        return copy;
      });
    };

    markLocalMutation();
    try {
      const res = await deleteVaultItemAction(id, activeHouseholdId);
      if (res.error) {
        restoreDeletedItem();
        showToast(res.error);
        return { error: res.error };
      }
      showToast("הפריט נמחק מהכספת");
    } catch {
      restoreDeletedItem();
      const errMsg = "שגיאת תקשורת במחיקת הפריט. נסה שוב.";
      showToast(errMsg);
      return { error: errMsg };
    }
  };

  const registerUploadedFiles = async (
    itemId: string,
    directRes: Awaited<ReturnType<typeof uploadFilesDirectToSupabase>>
  ): Promise<{ attachments: VaultAttachment[]; warning?: string }> => {
    if (directRes.uploaded.length === 0) {
      return {
        attachments: [],
        warning:
          directRes.errorMessage ??
          "הפריט נשמר, אך העלאת הקבצים המצורפים נכשלה.",
      };
    }

    try {
      const regRes = await registerAttachmentsAction(
        itemId,
        directRes.uploaded,
        activeHouseholdId
      );
      if (regRes.error || !regRes.attachments) {
        return {
          attachments: [],
          warning: regRes.error ?? "הפריט נשמר, אך רישום הקבצים נכשל.",
        };
      }

      const warning =
        directRes.failedCount > 0
          ? directRes.errorMessage ??
            `הפריט נשמר, אך ${directRes.failedCount} קבצים לא הועלו.`
          : undefined;

      return { attachments: regRes.attachments, warning };
    } catch {
      return {
        attachments: [],
        warning: "הפריט נשמר, אך שגיאת תקשורת מנעה את רישום הקבצים.",
      };
    }
  };

  const uploadAndRegisterFiles = async (
    itemId: string,
    files: File[]
  ): Promise<{ attachments: VaultAttachment[]; warning?: string }> => {
    if (files.length === 0) return { attachments: [] };
    try {
      const directRes = await uploadFilesDirectToSupabase(
        itemId,
        files,
        activeHouseholdId,
        isE2eeMode ? e2eeVaultKey : null
      );
      return registerUploadedFiles(itemId, directRes);
    } catch {
      return {
        attachments: [],
        warning: "שגיאת תקשורת בהעלאת הקבצים. ניתן לצרף אותם שוב בעריכה.",
      };
    }
  };

  const handleSaveItem = async (
    payload: SaveVaultItemPayload
  ): Promise<{ error?: string } | void> => {
    const { item: draftItem, newFiles, removedAttachmentIds, isEdit } = payload;

    if (newFiles.length > 0) {
      const fileError = validateClientFiles(newFiles);
      if (fileError) {
        return { error: fileError };
      }
    }

    if (!isLiveMode) {
      if (isEdit) {
        const existingItem = items.find((i) => i.id === draftItem.id);
        if (existingItem && removedAttachmentIds.length > 0) {
          const removedSet = new Set(removedAttachmentIds);
          revokeDemoBlobUrls(
            existingItem.attachments.filter((att) => removedSet.has(att.id))
          );
        }
        setItems((prev) =>
          prev.map((existing) =>
            existing.id === draftItem.id ? draftItem : existing
          )
        );
        showToast("השינויים נשמרו (תצוגת דמו)");
      } else {
        setItems((prev) => [draftItem, ...prev]);
        showToast("נוסף לכספת (תצוגת דמו)");
      }
      return;
    }

    // Zero-Knowledge E2EE Mode: encrypt all fields & `.enc` attachments strictly in browser
    if (isE2eeMode && e2eeVaultKey && activeHouseholdId) {
      markLocalMutation();
      try {
        const e2eePayload = await encryptVaultItemPayload(
          draftItem,
          e2eeVaultKey,
          activeHouseholdId
        );

        if (isEdit) {
          const expectedUpdatedAt =
            editingItem?.updatedAt ?? draftItem.updatedAt;
          const [res, directUploadRes] = await Promise.all([
            updateE2eeVaultItemAction({
              expectedHouseholdId: activeHouseholdId,
              expectedUpdatedAt,
              id: draftItem.id,
              itemType: draftItem.itemType,
              status: draftItem.status,
              expiresAt: draftItem.expiresAt,
              e2eePayload,
              removedAttachmentIds,
            }),
            newFiles.length > 0
              ? uploadFilesDirectToSupabase(
                  draftItem.id,
                  newFiles,
                  activeHouseholdId,
                  e2eeVaultKey
                ).catch(() => ({
                  uploaded: [],
                  failedCount: newFiles.length,
                  errorMessage: "שגיאת תקשורת בהעלאת הקבצים המוצפנים.",
                }))
              : Promise.resolve(null),
          ]);

          if (res.error || !res.item) {
            if (res.error?.includes("ממכשיר אחר")) router.refresh();
            return { error: res.error ?? "עדכון הפריט המוצפן נכשל." };
          }

          const { attachments: uploadedAttachments, warning: uploadWarning } =
            directUploadRes
              ? await registerUploadedFiles(res.item.id, directUploadRes)
              : { attachments: [] as VaultAttachment[], warning: undefined };

          const decryptedUpdated: VaultItem = {
            ...draftItem,
            id: res.item.id,
            status: res.item.status,
            expiresAt: res.item.expiresAt,
            createdByName: res.item.createdByName,
            createdAt: res.item.createdAt,
            updatedAt: res.item.updatedAt,
            isE2ee: true,
            attachments: [...res.item.attachments, ...uploadedAttachments],
          };

          setItems((prev) =>
            prev.map((existing) =>
              existing.id === decryptedUpdated.id ? decryptedUpdated : existing
            )
          );
          showToast(uploadWarning ?? "השינויים הוצפנו ונשמרו בענן");
          return;
        }

        const res = await createE2eeVaultItemAction({
          expectedHouseholdId: activeHouseholdId,
          itemType: draftItem.itemType,
          expiresAt: draftItem.expiresAt,
          e2eePayload,
        });
        if (res.error || !res.item) {
          return { error: res.error ?? "שמירת הפריט המוצפן נכשלה." };
        }

        const { attachments: uploadedAttachments, warning: uploadWarning } =
          await uploadAndRegisterFiles(res.item.id, newFiles);

        const createdDecrypted: VaultItem = {
          ...draftItem,
          id: res.item.id,
          status: res.item.status,
          expiresAt: res.item.expiresAt,
          createdByName: res.item.createdByName,
          createdAt: res.item.createdAt,
          updatedAt: res.item.updatedAt,
          isE2ee: true,
          attachments: [...res.item.attachments, ...uploadedAttachments],
        };

        setItems((prev) => [createdDecrypted, ...prev]);
        showToast(uploadWarning ?? "הוצפן מקצה לקצה ונשמר בכספת");
        return;
      } catch {
        return { error: "שגיאת הצפנה או תקשורת בשמירת הפריט. נסה שוב." };
      }
    }

    // Send ONLY lightweight metadata through Vercel Server Action (zero file bytes -> bypasses 4.5 MB cap!)
    const formData = new FormData();
    if (activeHouseholdId) {
      formData.set("expectedHouseholdId", activeHouseholdId);
    }
    formData.set("itemType", draftItem.itemType);
    formData.set("title", draftItem.title);
    formData.set("merchantOrIssuer", draftItem.merchantOrIssuer);
    formData.set("tags", JSON.stringify(draftItem.tags));
    if (draftItem.expiresAt) formData.set("expiresAt", draftItem.expiresAt);
    if (draftItem.notes) formData.set("notes", draftItem.notes);

    if (draftItem.itemType === "gift_card") {
      formData.set("amount", String(draftItem.metadata.originalAmount));
      formData.set("currency", draftItem.metadata.currency);
      if (isEdit) {
        formData.set(
          "remainingBalance",
          String(draftItem.metadata.remainingBalance)
        );
      }
      if (draftItem.metadata.cardCode) {
        formData.set("cardCode", draftItem.metadata.cardCode);
      }
      if (draftItem.metadata.pinCode) {
        formData.set("pinCode", draftItem.metadata.pinCode);
      }
      if (draftItem.metadata.redeemUrl) {
        formData.set("redeemUrl", draftItem.metadata.redeemUrl);
      }
    } else if (draftItem.itemType === "store_credit") {
      formData.set("amount", String(draftItem.metadata.originalAmount));
      formData.set("currency", draftItem.metadata.currency);
      if (isEdit) {
        formData.set(
          "remainingBalance",
          String(draftItem.metadata.remainingBalance)
        );
      }
      if (draftItem.metadata.cardCode) {
        formData.set("cardCode", draftItem.metadata.cardCode);
      }
      if (draftItem.metadata.branch) {
        formData.set("branch", draftItem.metadata.branch);
      }
      if (draftItem.metadata.receiptNumber) {
        formData.set("receiptNumber", draftItem.metadata.receiptNumber);
      }
    } else {
      formData.set("documentCategory", draftItem.metadata.documentCategory);
      if (draftItem.metadata.ownerName) {
        formData.set("ownerName", draftItem.metadata.ownerName);
      }
      if (draftItem.metadata.referenceNumber) {
        formData.set("referenceNumber", draftItem.metadata.referenceNumber);
      }
    }

    markLocalMutation();
    if (isEdit) {
      formData.set("id", draftItem.id);
      const expectedUpdatedAt = editingItem?.updatedAt ?? draftItem.updatedAt;
      if (expectedUpdatedAt) {
        formData.set("expectedUpdatedAt", expectedUpdatedAt);
      }
      if (removedAttachmentIds.length > 0) {
        formData.set(
          "removedAttachmentIds",
          JSON.stringify(removedAttachmentIds)
        );
      }

      try {
        // Because draftItem.id is already known on edit, upload new files to Storage
        // concurrently with the DB metadata update to cut latency nearly in half!
        const [res, directUploadRes] = await Promise.all([
          updateVaultItemAction(formData),
          newFiles.length > 0
            ? uploadFilesDirectToSupabase(
                draftItem.id,
                newFiles,
                activeHouseholdId
              ).catch(() => ({
                uploaded: [],
                failedCount: newFiles.length,
                errorMessage: "שגיאת תקשורת בהעלאת הקבצים.",
              }))
            : Promise.resolve(null),
        ]);

        if (res.error || !res.item) {
          if (res.error?.includes("ממכשיר אחר")) router.refresh();
          return { error: res.error ?? "עדכון הפריט נכשל." };
        }

        const { attachments: uploadedAttachments, warning: uploadWarning } =
          directUploadRes
            ? await registerUploadedFiles(res.item.id, directUploadRes)
            : { attachments: [] as VaultAttachment[], warning: undefined };

        const updatedFromServer = {
          ...res.item,
          attachments: [...res.item.attachments, ...uploadedAttachments],
        };

        setItems((prev) =>
          prev.map((existing) => {
            if (existing.id !== updatedFromServer.id) return existing;
            // Preserve already-signed preview URLs on untouched attachments
            const cachedUrlById = new Map(
              existing.attachments
                .filter((att) => att.previewUrl)
                .map((att) => [att.id, att.previewUrl!])
            );
            return {
              ...updatedFromServer,
              attachments: updatedFromServer.attachments.map((att) => ({
                ...att,
                previewUrl: att.previewUrl ?? cachedUrlById.get(att.id),
              })),
            };
          })
        );
        showToast(uploadWarning ?? res.warning ?? "השינויים נשמרו בכספת בענן");
        return;
      } catch {
        return { error: "שגיאת תקשורת בשמירת השינויים. בדוק חיבור ונסה שוב." };
      }
    }

    try {
      const res = await createVaultItemAction(formData);
      if (res.error || !res.item) {
        return { error: res.error ?? "שמירת הפריט נכשלה." };
      }

      const { attachments: uploadedAttachments, warning: uploadWarning } =
        await uploadAndRegisterFiles(res.item.id, newFiles);

      const createdItem: VaultItem = {
        ...res.item,
        attachments: [...res.item.attachments, ...uploadedAttachments],
      };

      setItems((prev) => [createdItem, ...prev]);
      showToast(uploadWarning ?? res.warning ?? "נשמר בכספת המשפחתית בענן");
    } catch {
      return { error: "שגיאת תקשורת בשמירת הפריט. בדוק חיבור ונסה שוב." };
    }
  };

  const handleAddAttachments = async (
    itemId: string,
    files: File[]
  ): Promise<{ error?: string } | void> => {
    if (files.length === 0) return;

    const fileError = validateClientFiles(files);
    if (fileError) {
      showToast(fileError);
      return { error: fileError };
    }

    if (!isLiveMode) {
      const localAttachments: VaultAttachment[] = files.map((file) => ({
        id: createLocalId("att-local"),
        fileName: file.name,
        mimeType: inferMimeTypeFromName(file.name, file.type),
        fileSizeBytes: file.size,
        previewUrl: URL.createObjectURL(file),
      }));
      setItems((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? { ...item, attachments: [...item.attachments, ...localAttachments] }
            : item
        )
      );
      showToast(
        localAttachments.length === 1
          ? "הקובץ צורף לפריט"
          : `${localAttachments.length} קבצים צורפו לפריט`
      );
      return;
    }

    markLocalMutation();
    const { attachments: added, warning } = await uploadAndRegisterFiles(
      itemId,
      files
    );

    if (added.length === 0) {
      const errMsg = warning ?? "העלאת הקבצים נכשלה.";
      showToast(errMsg);
      return { error: errMsg };
    }

    setItems((prev) =>
      prev.map((item) =>
        item.id === itemId
          ? { ...item, attachments: [...item.attachments, ...added] }
          : item
      )
    );
    showToast(
      warning ??
        (added.length === 1
          ? "הקובץ צורף ונשמר בענן"
          : `${added.length} קבצים צורפו ונשמרו בענן`)
    );
  };

  const handleDeleteAttachment = async (
    itemId: string,
    attachmentId: string
  ): Promise<{ error?: string } | void> => {
    const parentItem = items.find((item) => item.id === itemId);
    const removedAtt = parentItem?.attachments.find(
      (att) => att.id === attachmentId
    );
    if (!parentItem || !removedAtt) return;

    setItems((prev) =>
      prev.map((item) =>
        item.id === itemId
          ? {
              ...item,
              attachments: item.attachments.filter(
                (att) => att.id !== attachmentId
              ),
            }
          : item
      )
    );

    if (!isLiveMode) {
      revokeDemoBlobUrls([removedAtt]);
      showToast("הקובץ הוסר");
      return;
    }

    const restoreAttachment = () => {
      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== itemId) return item;
          if (item.attachments.some((att) => att.id === removedAtt.id)) {
            return item;
          }
          return {
            ...item,
            attachments: [...item.attachments, removedAtt],
          };
        })
      );
    };

    markLocalMutation();

    try {
      const res = await deleteAttachmentAction(
        itemId,
        attachmentId,
        activeHouseholdId
      );
      if (res.error) {
        restoreAttachment();
        showToast(res.error);
        return { error: res.error };
      }
      showToast("הקובץ נמחק מהכספת");
    } catch {
      restoreAttachment();
      const errMsg = "שגיאת תקשורת במחיקת הקובץ. נסה שוב.";
      showToast(errMsg);
      return { error: errMsg };
    }
  };

  const navItems: { id: NavTab; label: string; icon: typeof Home }[] = [
    { id: "home", label: "ראשי", icon: Home },
    { id: "vouchers", label: "שוברים וזיכויים", icon: Gift },
    { id: "documents", label: "מסמכים", icon: FileText },
  ];

  const activeNavIndex = searchQuery
    ? -1
    : navItems.findIndex((item) => item.id === activeTab);

  /**
   * Resets sub-filters on tab switch, records directional RTL transition, and scrolls back to top
   * (instant on switch, smooth when tapping the already-active tab, matching native iOS behavior).
   */
  const handleNavigateTab = (id: NavTab) => {
    const isSameTab = activeTab === id && !searchQuery && !activeTagFilter;
    const prevIndex = navItems.findIndex((item) => item.id === activeTab);
    const nextIndex = navItems.findIndex((item) => item.id === id);

    if (nextIndex !== prevIndex) {
      setTabTransitionDir(nextIndex > prevIndex ? "forward" : "backward");
    } else if (searchQuery) {
      setTabTransitionDir("backward");
    }

    setActiveTab(id);
    setSearchQuery("");
    setActiveTagFilter(null);
    if (!isSameTab) {
      setVoucherFilter("all");
      setDocCategoryFilter("הכל");
    }
    window.scrollTo({
      top: 0,
      left: 0,
      behavior: isSameTab ? "smooth" : "instant",
    });
  };

  const handleToggleTagFilter = useCallback((tag: string) => {
    setActiveTagFilter((prev) =>
      prev !== null && prev.toLowerCase() === tag.toLowerCase() ? null : tag
    );
  }, []);

  const handleSelectTagFromSheet = useCallback((tag: string) => {
    setSearchQuery("");
    setActiveTagFilter(tag);
  }, []);

  const handleSelectCard = useCallback((clicked: VaultItem) => {
    setSelectedItemId(clicked.id);
  }, []);

  const handleShowCashierCard = useCallback((clicked: BalanceVaultItem) => {
    setCashierItemId(clicked.id);
  }, []);

  const defaultAddType: VaultItemType =
    activeTab === "documents" ? "document" : "gift_card";

  const isAdmin = currentMember?.role === "admin";
  const pageTitle = searchQuery
    ? "תוצאות חיפוש"
    : activeTab === "home"
      ? "הכספת המשפחתית"
      : activeTab === "vouchers"
        ? "שוברים וזיכויים"
        : "מסמכים חשובים";

  const tabContentAnimClass = searchQuery
    ? ""
    : tabTransitionDir === "forward"
      ? "animate-tab-enter-forward"
      : tabTransitionDir === "backward"
        ? "animate-tab-enter-backward"
        : "";

  if (isE2eeMode && !e2eeVaultKey && currentMember && e2eeMetadata) {
    if (e2eeCheckingKeystore) {
      return (
        <main className="pt-safe pb-safe flex min-h-dvh items-center justify-center px-4 py-10">
          <div className="liquid-glass flex w-full max-w-sm flex-col items-center gap-3 rounded-[32px] p-8 text-center">
            <div className="h-9 w-9 animate-spin rounded-full border-3 border-brand/25 border-t-brand" />
            <p className="text-xs font-medium text-ink-secondary">
              בודק מפתח הצפנה מאובטח במכשיר...
            </p>
          </div>
        </main>
      );
    }

    return (
      <VaultLockScreen
        currentMember={currentMember}
        e2eeMetadata={e2eeMetadata}
        households={households}
        onUnlocked={(key) => {
          setE2eeKeyEntry({ householdId: currentMember.householdId, key });
          setE2eeCheckedHouseholdId(currentMember.householdId);
        }}
      />
    );
  }

  return (
    <div
      id="vault-workspace"
      data-hydrated={todayIso ? "true" : undefined}
      data-offline-ready={offlineReady ? "true" : undefined}
      className="min-h-dvh text-ink lg:flex"
    >
      {/* Desktop Floating Liquid Glass Navigation Rail (RTL — macOS Tahoe / iPadOS 26) */}
      <aside className="liquid-glass hidden lg:sticky lg:top-4 lg:my-4 lg:mr-4 lg:flex lg:h-[calc(100dvh-2rem)] lg:w-68 lg:shrink-0 lg:flex-col lg:justify-between lg:rounded-[30px] lg:p-5">
        <div>
          <div className="flex items-center gap-3 px-1">
            <Image
              src="/icons/icon-192.png"
              alt="הכספת המשפחתית"
              width={42}
              height={42}
              className="rounded-2xl shadow-sm ring-1 ring-white/50"
            />
            <div>
              <div className="text-base font-bold tracking-tight text-ink">
                הכספת המשפחתית
              </div>
              <div className="text-xs text-ink-muted">
                שוברים ומסמכים במקום אחד
              </div>
            </div>
          </div>

          <button
            id="desktop-add-button"
            type="button"
            onClick={() => {
              if (isOffline) {
                showToast(
                  "אין חיבור לאינטרנט — צפייה וברקודים לקופה זמינים, הוספה תתאפשר כשיחזור החיבור"
                );
                return;
              }
              setIsAddOpen(true);
            }}
            className="liquid-brand-btn mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold text-white"
          >
            <Plus className="h-4.5 w-4.5" />
            הוספה חדשה
          </button>

          <nav aria-label="ניווט ראשי" className="mt-5 space-y-1">
            <div className="relative grid grid-rows-3 gap-1.5">
              <span
                aria-hidden="true"
                className="liquid-tab-indicator pointer-events-none absolute inset-x-0 top-0 h-11 rounded-full"
                style={{
                  transform: `translate3d(0, calc(${Math.max(0, activeNavIndex)} * (100% + 6px)), 0)`,
                  opacity: activeNavIndex >= 0 ? 1 : 0,
                }}
              />
              {navItems.map(({ id, label, icon: Icon }) => {
                const active = activeTab === id && !searchQuery;
                return (
                  <button
                    key={id}
                    id={`desktop-nav-${id}`}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => handleNavigateTab(id)}
                    className={`relative z-10 flex h-11 w-full items-center gap-3 rounded-full px-4 text-sm transition-colors duration-200 ${
                      active
                        ? "font-semibold text-brand"
                        : "font-medium text-ink-secondary hover:bg-subtle/60 hover:text-ink"
                    }`}
                  >
                    <Icon
                      className={`h-4.5 w-4.5 transition-transform duration-250 ${
                        active ? "scale-110" : "scale-100"
                      }`}
                    />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="my-3 h-px bg-hairline/80" />
            <div className="px-4 pb-1 text-[11px] font-semibold tracking-wide text-ink-muted">
              כלים וניהול
            </div>

            <button
              id="desktop-expiry-reminders-button"
              type="button"
              onClick={() => setIsExpiryOpen(true)}
              className="flex w-full items-center justify-between gap-2 rounded-full px-4 py-2.5 text-sm font-medium text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
            >
              <span className="flex items-center gap-3">
                <Bell className="h-4.5 w-4.5" />
                <span>תזכורות תפוגה</span>
              </span>
              {summary.expiringSoon.length + summary.expiredActive.length >
                0 && (
                <span className="rounded-full bg-gold-soft px-2 py-0.5 text-[11px] font-bold text-gold tabular-nums">
                  {summary.expiringSoon.length + summary.expiredActive.length}
                </span>
              )}
            </button>

            <button
              id="desktop-shortcut-button"
              type="button"
              onClick={() => {
                if (isOffline) {
                  showToast("הגדרת קיצור דרך זמינה רק עם חיבור לאינטרנט");
                  return;
                }
                setIsShortcutOpen(true);
              }}
              className="flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-sm font-medium text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
            >
              <Smartphone className="h-4.5 w-4.5" />
              <span>שיתוף מהאייפון</span>
            </button>

            <button
              id="desktop-settings-button"
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              className="flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-sm font-medium text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
            >
              <Settings className="h-4.5 w-4.5" />
              <span>הגדרות וגיבוי</span>
            </button>

            {isLiveMode && isAdmin && (
              <button
                id="desktop-family-members-button"
                type="button"
                onClick={() => {
                  if (isOffline) {
                    showToast("ניהול חברי משפחה זמין רק עם חיבור לאינטרנט");
                    return;
                  }
                  setIsMembersOpen(true);
                }}
                className="flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-sm font-medium text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
              >
                <Users className="h-4.5 w-4.5" />
                <span>ניהול משפחה</span>
              </button>
            )}
          </nav>
        </div>

        {/* Account / Security Status Footer */}
        {isLiveMode && currentMember ? (
          <div className="rounded-[22px] border border-hairline bg-subtle/80 p-3.5 text-xs backdrop-blur-md">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 font-semibold text-brand">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span className="truncate">שלום, {currentMember.displayName}</span>
              </div>
              <button
                id="desktop-sync-button"
                type="button"
                onClick={handleManualRefresh}
                aria-label="סנכרן נתונים מהענן"
                title="סנכרן נתונים מהענן"
                className="liquid-orb flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-muted hover:text-brand"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin text-brand" : ""}`}
                />
              </button>
            </div>
            <div
              dir="ltr"
              className="mt-1 truncate text-right font-mono text-[11px] text-ink-muted"
            >
              {currentMember.email}
            </div>
            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              className="mt-2 flex w-full items-center justify-between gap-2 rounded-full bg-card/75 px-2.5 py-1 text-[11px] font-semibold text-ink-secondary transition-colors hover:text-brand"
            >
              <span className="truncate">{currentMember.householdName}</span>
              {households.length > 1 && (
                <span className="shrink-0 rounded-full bg-brand-soft px-1.5 py-0.5 text-[10px] text-brand tabular-nums">
                  {households.length}
                </span>
              )}
            </button>
            <div className="mt-2.5 border-t border-hairline pt-2">
              <SignOutButton
                id="desktop-sign-out-button"
                label="התנתק מהחשבון"
                className="w-full justify-start rounded-full px-2 py-1"
              />
            </div>
          </div>
        ) : (
          <div className="rounded-[22px] border border-hairline bg-subtle/80 p-3.5 text-xs backdrop-blur-md">
            <div className="flex items-center gap-2 font-semibold text-brand">
              <ShieldCheck className="h-4 w-4" />
              מצב תצוגת דמו מקומית
            </div>
            <p className="mt-1.5 leading-relaxed text-ink-secondary">
              הוסף משתני Supabase ב-Vercel כדי להפעיל התחברות Google ושמירה
              בענן.
            </p>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sticky Translucent Liquid Glass Header (z-[45] sits above mobile z-40 bottom dock) */}
        <header className="glass-bar header-safe-top sticky top-0 z-[45] border-b border-hairline/60 px-4 pb-2.5 lg:px-8 lg:py-3.5">
          <div className="mx-auto flex max-w-4xl flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
            {/* Top Row: Brand/Title + Clean 2-Orb Action Cluster (Mobile) */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <Image
                  src="/icons/icon-192.png"
                  alt="הכספת המשפחתית"
                  width={34}
                  height={34}
                  className="shrink-0 rounded-2xl shadow-sm ring-1 ring-white/50 lg:hidden"
                />
                <div className="min-w-0">
                  <h1
                    key={searchQuery ? "search" : activeTab}
                    className={`truncate text-lg font-bold leading-tight tracking-tight text-ink lg:text-2xl ${
                      tabTransitionDir !== "none" || searchQuery
                        ? "animate-tab-panel-in"
                        : ""
                    }`}
                  >
                    {pageTitle}
                  </h1>
                  <p className="truncate text-[11px] text-ink-muted lg:hidden">
                    {isLiveMode && currentMember
                      ? `${currentMember.householdName} • ${currentMember.displayName}`
                      : "תצוגת דמו"}
                  </p>
                </div>
              </div>

              {/* Mobile Floating Glass Orbs (Option A: Reminders Bell + Liquid Glass Menu Dropdown) */}
              <div className="flex shrink-0 items-center gap-2 lg:hidden">
                <button
                  id="mobile-expiry-reminders-button"
                  type="button"
                  onClick={() => setIsExpiryOpen(true)}
                  aria-label="תזכורות תפוגה"
                  className="liquid-orb relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:text-brand"
                >
                  <Bell className="h-4.5 w-4.5" />
                  {summary.expiringSoon.length + summary.expiredActive.length >
                    0 && (
                    <span className="absolute -top-0.5 -left-0.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-gold px-1 text-[10px] font-bold text-white shadow-xs tabular-nums">
                      {summary.expiringSoon.length +
                        summary.expiredActive.length}
                    </span>
                  )}
                </button>

                <MobileHeaderMenu
                  isLiveMode={isLiveMode}
                  isAdmin={isAdmin}
                  isOffline={isOffline}
                  isRefreshing={isRefreshing}
                  currentMember={currentMember}
                  households={households}
                  onManualRefresh={handleManualRefresh}
                  onOpenShortcut={() => {
                    if (isOffline) {
                      showToast("הגדרת קיצור דרך זמינה רק עם חיבור לאינטרנט");
                      return;
                    }
                    setIsShortcutOpen(true);
                  }}
                  onOpenMembers={() => {
                    if (isOffline) {
                      showToast("ניהול חברי משפחה זמין רק עם חיבור לאינטרנט");
                      return;
                    }
                    setIsMembersOpen(true);
                  }}
                  onOpenSettings={() => setIsSettingsOpen(true)}
                />
              </div>
            </div>

            {/* Floating Pill Liquid Glass Search Bubble */}
            <div className="relative w-full lg:max-w-sm">
              <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
              <input
                id="global-search-input"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="חיפוש חנות, ביטוח, קוד, סניף..."
                className="liquid-pill h-10 w-full rounded-full pr-10 pl-9 text-base sm:text-sm text-ink placeholder:text-ink-muted transition-all focus:outline-none focus:ring-2 focus:ring-brand/40"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="נקה חיפוש"
                  onClick={() => setSearchQuery("")}
                  className="absolute left-3 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-ink-muted/20 text-ink-secondary hover:bg-ink-muted/35 hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="mx-auto w-full max-w-4xl flex-1 px-4 pb-32 pt-3.5 lg:px-8 lg:pb-12 lg:pt-5">
          {isOffline && (
            <div
              id="offline-mode-banner"
              role="status"
              className="liquid-glass mb-3.5 flex items-center justify-between gap-3 rounded-[20px] border-warning/35 bg-warning-soft/90 px-3.5 py-2.5 text-xs text-warning"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <WifiOff className="h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <span className="font-semibold">
                    מצב לא מקוון — מציג נתונים שמורים מהמכשיר
                  </span>
                  <span className="block text-[11px] opacity-90">
                    ברקודים, QR וקודים זמינים לקופה כרגיל
                    {formatSyncClockTime(lastSyncedAt)
                      ? ` · סונכרן בשעה ${formatSyncClockTime(lastSyncedAt)}`
                      : ""}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Directional RTL Animated Tab Viewport */}
          <div key={activeTab} className={tabContentAnimClass}>
          {/* Apple Wallet Ocean Blue Liquid Glass Hero Card (Home Tab) */}
          {activeTab === "home" && !searchQuery && (
            <section
              id="home-balance-hero"
              aria-label="סיכום יתרות"
              className="liquid-hero mb-4 overflow-hidden rounded-[26px] p-4 text-white sm:mb-5 sm:rounded-[30px] sm:p-6"
            >
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2 sm:block">
                    <p className="text-[11px] font-medium tracking-wide text-white/80 sm:text-xs">
                      יתרת שוברים וזיכויים זמינה
                    </p>
                  </div>

                  <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                    <div className="text-[2.15rem] font-bold leading-none tracking-tight tabular-nums sm:text-[2.65rem]">
                      {formatMoney(summary.totalBalanceIls, "ILS")}
                    </div>
                    {summary.secondaryCurrencies.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-white/95 tabular-nums">
                        {summary.secondaryCurrencies.map((curr) => (
                          <span
                            key={curr}
                            className="rounded-full border border-white/25 bg-white/16 px-2.5 py-0.5 text-[11px] font-semibold backdrop-blur-md"
                          >
                            + {formatMoney(summary.totalsByCurrency[curr], curr)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Unified Frosted Glass Counter Capsule */}
                <div className="inline-flex w-fit items-center gap-2.5 rounded-full border border-white/22 bg-white/14 px-3 py-1.5 text-[11.5px] backdrop-blur-md sm:px-3.5 sm:text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold tabular-nums">
                      {summary.activeVouchersCount}
                    </span>
                    <span className="text-white/85">שוברים פעילים</span>
                  </div>
                  <span
                    aria-hidden="true"
                    className="h-3.5 w-px shrink-0 bg-white/25"
                  />
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold tabular-nums">
                      {summary.documentsCount}
                    </span>
                    <span className="text-white/85">מסמכים</span>
                  </div>
                </div>
              </div>

              {/* Expiring Soon or Expired Frosted Alert Capsule */}
              {(summary.expiringSoon.length > 0 ||
                summary.expiredActive.length > 0) && (
                <button
                  id="expiring-soon-banner"
                  type="button"
                  onClick={() => setIsExpiryOpen(true)}
                  className="mt-3.5 flex w-full items-center justify-between gap-2.5 rounded-2xl border border-white/22 bg-white/15 px-3.5 py-2 text-right text-xs backdrop-blur-md transition-all hover:bg-white/22 active:scale-[0.99]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#FFE08A]" />
                    <span className="truncate font-medium">
                      {summary.expiringSoon.length > 0
                        ? summary.expiringSoon.length === 1
                          ? `פג תוקף בקרוב: ${summary.expiringSoon[0].title}`
                          : `${summary.expiringSoon.length} פריטים שפג תוקפם ב-30 הימים הקרובים`
                        : `${summary.expiredActive.length} פריטים שפג תוקפם — לחץ לבדיקה`}
                    </span>
                  </div>
                  <span className="shrink-0 text-[11px] font-semibold text-[#FFE08A]">
                    לתזכורות
                  </span>
                </button>
              )}
            </section>
          )}

          {/* Contextual Sub-Filters */}
          {!searchQuery && activeTab === "vouchers" && (
            <>
              {/* Compact Multi-Currency Active Vouchers Summary Strip */}
              <div
                id="vouchers-summary-strip"
                className="liquid-glass mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[20px] px-3.5 py-2.5"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[11px] font-medium text-ink-muted">
                    יתרה פעילה
                  </span>
                  <span className="text-[15px] font-bold text-brand tabular-nums">
                    {formatMoney(summary.totalBalanceIls, "ILS")}
                  </span>
                  {summary.secondaryCurrencies.map((curr) => (
                    <span
                      key={curr}
                      className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand tabular-nums"
                    >
                      + {formatMoney(summary.totalsByCurrency[curr], curr)}
                    </span>
                  ))}
                  <span className="text-[11px] text-ink-muted tabular-nums">
                    · {summary.activeVouchersCount} פעילים
                  </span>
                </div>

                {summary.expiringVouchersSoon.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsExpiryOpen(true)}
                    className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2.5 py-1 text-[11px] font-semibold text-warning transition-colors hover:bg-warning hover:text-white"
                  >
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    <span>
                      {summary.expiringVouchersSoon.length === 1
                        ? "שובר 1 פג תוקף בקרוב"
                        : `${summary.expiringVouchersSoon.length} פגי תוקף בקרוב`}
                    </span>
                  </button>
                )}
              </div>

              <div
                id="voucher-filter-bar"
                className="mb-3 flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible"
              >
                {(
                  [
                    { id: "all", label: "הכל" },
                    { id: "gift_card", label: "שוברי מתנה" },
                    { id: "store_credit", label: "זיכויים" },
                    { id: "used", label: "נוצלו" },
                  ] as { id: VoucherFilter; label: string }[]
                ).map((pill) => {
                  const active = voucherFilter === pill.id;
                  return (
                    <button
                      key={pill.id}
                      id={`voucher-filter-${pill.id}`}
                      type="button"
                      onClick={() => setVoucherFilter(pill.id)}
                      className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all active:scale-95 ${
                        active
                          ? "liquid-brand-btn text-white"
                          : "liquid-pill text-ink-secondary hover:text-ink"
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {!searchQuery && activeTab === "documents" && (
            <div
              id="doc-filter-bar"
              className="mb-3 flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible"
            >
              {["הכל", ...allDocumentCategories].map((cat) => {
                const active =
                  effectiveDocCategoryFilter.toLowerCase() ===
                  cat.toLowerCase();
                return (
                  <button
                    key={cat}
                    id={`doc-filter-${cat}`}
                    type="button"
                    onClick={() => setDocCategoryFilter(cat)}
                    className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all active:scale-95 ${
                      active
                        ? "liquid-brand-btn text-white"
                        : "liquid-pill text-ink-secondary hover:text-ink"
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          )}

          {/* Quiet Tag Filter Strip (Single-Row Scrollable Capsules) */}
          {!searchQuery && tabScopedTags.length > 0 && (
            <div
              id="tag-filter-bar"
              className="mb-3.5 flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible"
            >
              <span
                className="inline-flex shrink-0 items-center pl-0.5 text-ink-muted"
                title="סינון לפי תגית"
              >
                <Tag className="h-3.5 w-3.5" />
                <span className="sr-only">תגיות:</span>
              </span>
              {activeTagFilter && (
                <button
                  id="clear-tag-filter"
                  type="button"
                  onClick={() => setActiveTagFilter(null)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-[11px] font-semibold text-brand transition-colors hover:bg-brand hover:text-white"
                >
                  <X className="h-3 w-3" />
                  נקה
                </button>
              )}
              {tabScopedTags.map((tag) => {
                const active =
                  activeTagFilter !== null &&
                  activeTagFilter.toLowerCase() === tag.toLowerCase();
                return (
                  <button
                    key={tag}
                    id={`tag-filter-${tag}`}
                    type="button"
                    onClick={() => handleToggleTagFilter(tag)}
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition-all active:scale-95 ${
                      active
                        ? "liquid-brand-btn text-white font-semibold"
                        : "border border-hairline/80 bg-card/60 text-ink-secondary backdrop-blur-sm hover:border-brand/30 hover:text-brand"
                    }`}
                  >
                    #{tag}
                  </button>
                );
              })}
            </div>
          )}

          {/* Section Heading & Smart Sort Pill */}
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="text-[13px] font-semibold text-ink-secondary">
                {searchQuery
                  ? `נמצאו ${visibleItems.length} תוצאות`
                  : activeTab === "home"
                    ? "פריטים פעילים בכספת"
                    : activeTab === "vouchers"
                      ? "שוברים וזיכויים"
                      : "מסמכים חשובים"}
              </h2>
              {!searchQuery && (
                <span className="rounded-full bg-subtle/85 px-2 py-0.5 text-[11px] font-medium text-ink-muted tabular-nums">
                  {visibleItems.length}
                </span>
              )}
              {activeTagFilter && (
                <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand">
                  #{activeTagFilter}
                  <button
                    type="button"
                    aria-label={`הסר סינון תגית ${activeTagFilter}`}
                    onClick={() => setActiveTagFilter(null)}
                    className="hover:text-ink"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
            </div>

            {(visibleItems.length > 1 || effectiveSortBy !== "newest") && (
              <label className="relative inline-flex shrink-0 items-center">
                <ArrowUpDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-ink-muted" />
                <select
                  id="vault-sort-select"
                  aria-label="מיון פריטים"
                  value={effectiveSortBy}
                  onChange={(e) =>
                    setSortBy(e.target.value as VaultSortOption)
                  }
                  className="liquid-pill h-8 appearance-none rounded-full pr-7.5 pl-3 text-base font-medium text-ink-secondary transition-colors focus:outline-none focus:ring-2 focus:ring-brand/35 sm:text-[11.5px]"
                >
                  {VAULT_SORT_OPTIONS.filter(
                    (opt) =>
                      !opt.vouchersOnly ||
                      activeTab !== "documents" ||
                      Boolean(searchQuery)
                  ).map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {/* Vault Items Grid */}
          <div
            key={`${voucherFilter}-${effectiveDocCategoryFilter}-${activeTagFilter ?? ""}`}
            className={
              voucherFilter !== "all" ||
              effectiveDocCategoryFilter !== "הכל" ||
              activeTagFilter !== null
                ? "animate-tab-panel-in"
                : undefined
            }
          >
            {visibleItems.length > 0 ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-3.5">
                {visibleItems.map((item) => (
                  <VaultItemCard
                    key={item.id}
                    item={item}
                    todayIso={todayIso}
                    isCopied={copiedId === item.id}
                    activeTagFilter={activeTagFilter}
                    onSelect={handleSelectCard}
                    onCopyCode={handleCopyCode}
                    onSelectTag={handleToggleTagFilter}
                    onShowCashierCode={handleShowCashierCard}
                  />
                ))}
              </div>
            ) : (
              <div className="liquid-glass rounded-[30px] px-6 py-12 text-center">
                <p className="text-sm font-semibold text-ink">
                  {items.length === 0
                    ? "הכספת המשפחתית עדיין ריקה"
                    : "לא נמצאו פריטים להצגה"}
                </p>
                <p className="mt-1 text-xs text-ink-muted">
                  {items.length === 0
                    ? "הוסף את השובר, הזיכוי או המסמך הראשון — אפשר גם לסרוק ישירות מתמונה!"
                    : "נסה לשנות את הסינון או הוסף פריט חדש לכספת המשפחתית."}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {searchQuery && (
                    <button
                      id="empty-clear-search"
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="liquid-pill inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-ink-secondary hover:text-ink"
                    >
                      <X className="h-3.5 w-3.5" />
                      נקה חיפוש
                    </button>
                  )}
                  {activeTagFilter && (
                    <button
                      id="empty-clear-tag"
                      type="button"
                      onClick={() => setActiveTagFilter(null)}
                      className="liquid-pill inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-ink-secondary hover:text-ink"
                    >
                      <X className="h-3.5 w-3.5" />
                      נקה סינון תגית
                    </button>
                  )}
                  <button
                    id="empty-add-item-button"
                    type="button"
                    onClick={() => {
                      if (isOffline) {
                        showToast(
                          "אין חיבור לאינטרנט — צפייה וברקודים לקופה זמינים, הוספה תתאפשר כשיחזור החיבור"
                        );
                        return;
                      }
                      setIsAddOpen(true);
                    }}
                    className="liquid-brand-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-white"
                  >
                    <Plus className="h-4 w-4" />
                    הוסף פריט חדש
                  </button>
                </div>
              </div>
            )}
          </div>
          </div>
        </main>
      </div>

      {/* Mobile Apple iOS 26 Floating Liquid Glass Pill Tab Bar + Detached "+" Orb */}
      <nav
        aria-label="ניווט תחתון"
        className="bottom-safe-float pointer-events-none fixed inset-x-0 z-40 px-4 lg:hidden"
      >
        <div className="pointer-events-auto mx-auto flex max-w-md items-center gap-2.5">
          {/* Floating Liquid Glass Capsule with Spring-Gliding Active Pill */}
          <div className="liquid-dock flex-1 rounded-full p-1.5">
            <div className="relative grid grid-cols-3">
              <span
                aria-hidden="true"
                className="liquid-tab-indicator pointer-events-none absolute inset-y-0 right-0 w-1/3 rounded-full"
                style={{
                  transform: `translate3d(${Math.max(0, activeNavIndex) * -100}%, 0, 0)`,
                  opacity: activeNavIndex >= 0 ? 1 : 0,
                }}
              />
              {navItems.map(({ id, label, icon: Icon }) => {
                const active = activeTab === id && !searchQuery;
                return (
                  <button
                    key={id}
                    id={`mobile-nav-${id}`}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => handleNavigateTab(id)}
                    className={`relative z-10 flex flex-col items-center justify-center gap-0.5 rounded-full px-2 py-2 text-[10px] transition-colors duration-200 active:scale-95 ${
                      active
                        ? "font-semibold text-brand"
                        : "font-medium text-ink-secondary hover:text-ink"
                    }`}
                  >
                    <Icon
                      className={`h-4.5 w-4.5 transition-transform duration-300 ${
                        active ? "-translate-y-0.5 scale-110" : "scale-100"
                      }`}
                    />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Detached Circular Ocean Blue Liquid Glass "+" Orb */}
          <button
            id="mobile-add-button"
            type="button"
            onClick={() => {
              if (isOffline) {
                showToast(
                  "אין חיבור לאינטרנט — צפייה וברקודים לקופה זמינים, הוספה תתאפשר כשיחזור החיבור"
                );
                return;
              }
              setIsAddOpen(true);
            }}
            aria-label="הוספה חדשה"
            className="liquid-brand-btn flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-white"
          >
            <Plus className="h-6 w-6 stroke-[2.4]" />
          </button>
        </div>
      </nav>

      {/* Modals & Sheets (Lazy-loaded via next/dynamic) */}
      {selectedItem && !editingItem && (
        <ItemDetailSheet
          key={selectedItem.id}
          item={selectedItem}
          todayIso={todayIso}
          isLiveMode={isLiveMode}
          isOffline={isOffline}
          householdId={activeHouseholdId}
          e2eeVaultKey={e2eeVaultKey}
          e2eeRsaPrivateKey={e2eeRsaPrivateKey}
          copiedItemId={copiedId}
          onClose={() => setSelectedItemId(null)}
          onEdit={(item) => {
            if (isOffline) {
              showToast("עריכה זמינה רק עם חיבור לאינטרנט");
              return;
            }
            setEditingItem(item);
          }}
          onCopyCode={handleCopyCode}
          onDeductBalance={handleDeductBalance}
          onSetBalance={handleSetBalance}
          onToggleUsed={handleToggleUsed}
          onDelete={handleDelete}
          onAddAttachments={handleAddAttachments}
          onDeleteAttachment={handleDeleteAttachment}
          onSelectTag={handleSelectTagFromSheet}
          onNotify={showToast}
        />
      )}

      {cashierItem && cashierItem.metadata.cardCode && (
        <CashierCodeModal
          item={cashierItem}
          code={cashierItem.metadata.cardCode}
          pinCode={
            cashierItem.itemType === "gift_card"
              ? cashierItem.metadata.pinCode
              : undefined
          }
          isCopied={copiedId === cashierItem.id}
          onCopyCode={handleCopyCode}
          onClose={() => setCashierItemId(null)}
        />
      )}

      {(isAddOpen || editingItem) && (
        <AddItemModal
          key={editingItem?.id ?? "new-item"}
          defaultType={defaultAddType}
          editingItem={editingItem}
          createdByName={currentMember?.displayName ?? "מתן"}
          householdId={activeHouseholdId}
          isLiveMode={isLiveMode}
          isE2eeMode={isE2eeMode}
          existingItems={items}
          existingTags={allTags}
          existingDocumentCategories={allDocumentCategories}
          onClose={() => {
            setIsAddOpen(false);
            setEditingItem(null);
          }}
          onOpenExistingItem={(itemId) => {
            setIsAddOpen(false);
            setEditingItem(null);
            setSelectedItemId(itemId);
          }}
          onOpenShortcutSetup={() => {
            setIsAddOpen(false);
            setEditingItem(null);
            if (isOffline) {
              showToast("הגדרת קיצור דרך זמינה רק עם חיבור לאינטרנט");
              return;
            }
            setIsShortcutOpen(true);
          }}
          onSave={handleSaveItem}
        />
      )}

      {isExpiryOpen && (
        <ExpiryRemindersModal
          items={items}
          todayIso={todayIso}
          isLiveMode={isLiveMode}
          isAdmin={isAdmin}
          householdId={activeHouseholdId}
          onClose={() => setIsExpiryOpen(false)}
          onSelectItem={(itemId) => setSelectedItemId(itemId)}
          onNotify={showToast}
        />
      )}

      {isMembersOpen && currentMember && (
        <FamilyMembersModal
          currentMember={currentMember}
          members={familyMembers}
          e2eeMetadata={e2eeMetadata}
          onClose={() => setIsMembersOpen(false)}
          onMembersChange={setFamilyMembers}
          onNotify={showToast}
        />
      )}

      {isShortcutOpen && (
        <IosShortcutModal
          isLiveMode={isLiveMode}
          householdId={activeHouseholdId}
          onClose={() => setIsShortcutOpen(false)}
          onNotify={showToast}
        />
      )}

      {isSettingsOpen && (
        <VaultSettingsModal
          items={items}
          isLiveMode={isLiveMode}
          currentMember={currentMember}
          households={households}
          onClose={() => setIsSettingsOpen(false)}
          onOpenShortcutSetup={() => {
            setIsSettingsOpen(false);
            if (isOffline) {
              showToast("הגדרת קיצור דרך זמינה רק עם חיבור לאינטרנט");
              return;
            }
            setIsShortcutOpen(true);
          }}
          onOpenE2eeUpgrade={
            isLiveMode && isAdmin && currentMember?.encryptionMode !== "e2ee"
              ? () => {
                  setIsSettingsOpen(false);
                  setIsE2eeUpgradeOpen(true);
                }
              : undefined
          }
          onLockE2eeDevice={
            isE2eeMode && activeHouseholdId
              ? () => {
                  void Promise.allSettled([
                    clearHouseholdVaultKey(
                      activeHouseholdId,
                      currentMember?.email
                    ),
                    clearOfflineVaultCache(),
                  ]);
                  e2eeRsaKeyRef.current = null;
                  unsealingIdsRef.current.clear();
                  setItems([]);
                  setSelectedItemId(null);
                  setCashierItemId(null);
                  setEditingItem(null);
                  setE2eeKeyEntry(null);
                  setE2eeRsaEntry(null);
                  setE2eeCheckedHouseholdId(activeHouseholdId);
                  setIsSettingsOpen(false);
                  showToast("הכספת ננעלה ונמחקו נתונים מקומיים ממכשיר זה");
                }
              : undefined
          }
          onNotify={showToast}
        />
      )}

      {isE2eeUpgradeOpen && currentMember && (
        <E2eeUpgradeWizardModal
          currentMember={currentMember}
          items={items}
          onClose={() => setIsE2eeUpgradeOpen(false)}
          onUpgraded={(key) => {
            setE2eeKeyEntry({ householdId: currentMember.householdId, key });
            setE2eeCheckedHouseholdId(currentMember.householdId);
            setIsE2eeUpgradeOpen(false);
            router.refresh();
          }}
          onNotify={showToast}
        />
      )}

      {/* Top Toast Notification (z-[80] floats above CashierCodeModal z-[70]) */}
      {toastMessage && (
        <div
          role="status"
          className="fixed top-4 left-1/2 z-[80] max-w-[92vw] -translate-x-1/2 rounded-full border border-white/15 bg-[#0c1726]/90 px-4 py-2 text-center text-xs font-medium text-white shadow-xl backdrop-blur-md"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
