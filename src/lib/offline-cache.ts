"use client";

import { useSyncExternalStore } from "react";
import { base64UrlToBytes, bytesToBase64Url } from "@/lib/crypto/e2ee-client";
import type { VaultAttachment, VaultItem } from "@/types/vault";

const DB_NAME = "family-vault-offline";
const DB_VERSION = 1;
const STORE_NAME = "snapshots";
const SNAPSHOT_KEY = "vault";
const E2EE_SNAPSHOT_PREFIX = "e2ee-snap:v1:";

export const OFFLINE_PAGES_CACHE = "family-vault-pages-v1";

export interface OfflineVaultSnapshot {
  version: 1;
  ownerKey: string;
  savedAt: number;
  items: VaultItem[];
  /** Present ONLY in Zero-Knowledge E2EE mode; `items` is always `[]` on disk */
  encryptedPayload?: string;
}

function isIndexedDbAvailable(): boolean {
  return typeof window !== "undefined" && "indexedDB" in window;
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) return Promise.resolve(null);

  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function encryptSnapshotItems(
  items: VaultItem[],
  ownerKey: string,
  vaultKey: CryptoKey
): Promise<string | null> {
  if (typeof globalThis.crypto === "undefined" || !globalThis.crypto.subtle) {
    return null;
  }
  try {
    const iv = new Uint8Array(12);
    globalThis.crypto.getRandomValues(iv);
    const plaintext = new TextEncoder().encode(JSON.stringify(items));
    const aad = new TextEncoder().encode(`e2ee-offline:v1:${ownerKey}`);
    const ciphertext = await globalThis.crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(aad),
        tagLength: 128,
      },
      vaultKey,
      toArrayBuffer(plaintext)
    );
    return `${E2EE_SNAPSHOT_PREFIX}${bytesToBase64Url(iv)}:${bytesToBase64Url(
      new Uint8Array(ciphertext)
    )}`;
  } catch {
    return null;
  }
}

async function decryptSnapshotItems(
  encryptedPayload: string,
  ownerKey: string,
  vaultKey: CryptoKey
): Promise<VaultItem[] | null> {
  if (
    !encryptedPayload.startsWith(E2EE_SNAPSHOT_PREFIX) ||
    typeof globalThis.crypto === "undefined" ||
    !globalThis.crypto.subtle
  ) {
    return null;
  }
  const rest = encryptedPayload.slice(E2EE_SNAPSHOT_PREFIX.length);
  const sep = rest.indexOf(":");
  if (sep <= 0) return null;
  try {
    const iv = base64UrlToBytes(rest.slice(0, sep));
    const ct = base64UrlToBytes(rest.slice(sep + 1));
    const aad = new TextEncoder().encode(`e2ee-offline:v1:${ownerKey}`);
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(aad),
        tagLength: 128,
      },
      vaultKey,
      toArrayBuffer(ct)
    );
    const parsed = JSON.parse(new TextDecoder().decode(plainBuf));
    return Array.isArray(parsed) ? (parsed as VaultItem[]) : null;
  } catch {
    return null;
  }
}

/**
 * Strips ephemeral signed cloud URLs and in-memory blob: URLs before writing to
 * IndexedDB so offline snapshots never hold expired tokens or dangling blobs,
 * while preserving all checkout-critical fields (codes, PINs, balances, tags).
 */
function sanitizeAttachmentsForCache(
  attachments: VaultAttachment[]
): VaultAttachment[] {
  return attachments.map((att) => {
    const isEphemeral =
      Boolean(att.storagePath) || Boolean(att.previewUrl?.startsWith("blob:"));
    return isEphemeral ? { ...att, previewUrl: undefined } : att;
  });
}

export function sanitizeItemsForOfflineCache(items: VaultItem[]): VaultItem[] {
  return items.map((item) => ({
    ...item,
    attachments: sanitizeAttachmentsForCache(item.attachments),
  }));
}

function getSnapshotKey(ownerKey: string): string {
  return ownerKey === "demo" ? SNAPSHOT_KEY : ownerKey;
}

export async function saveOfflineVaultSnapshot(
  ownerKey: string,
  items: VaultItem[],
  options?: { e2eeVaultKey?: CryptoKey | null; isE2eeMode?: boolean }
): Promise<number | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return null;
  }

  const sanitized = sanitizeItemsForOfflineCache(items);
  let encryptedPayload: string | undefined;

  if (options?.isE2eeMode) {
    // Zero-Knowledge guarantee: NEVER persist plaintext E2EE items to IndexedDB
    if (!options.e2eeVaultKey) return null;
    const encrypted = await encryptSnapshotItems(
      sanitized,
      ownerKey,
      options.e2eeVaultKey
    );
    if (!encrypted) return null;
    encryptedPayload = encrypted;
  }

  const db = await openOfflineDb();
  if (!db) return null;

  const savedAt = Date.now();
  const payload: OfflineVaultSnapshot = {
    version: 1,
    ownerKey,
    savedAt,
    items: encryptedPayload ? [] : sanitized,
    ...(encryptedPayload ? { encryptedPayload } : {}),
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(payload, getSnapshotKey(ownerKey));
      tx.oncomplete = () => {
        db.close();
        resolve(savedAt);
      };
      tx.onerror = () => {
        db.close();
        resolve(null);
      };
      tx.onabort = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function loadOfflineVaultSnapshot(
  expectedOwnerKey: string,
  options?: { e2eeVaultKey?: CryptoKey | null; isE2eeMode?: boolean }
): Promise<OfflineVaultSnapshot | null> {
  const db = await openOfflineDb();
  if (!db) return null;

  const rawSnapshot = await new Promise<OfflineVaultSnapshot | null>(
    (resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(getSnapshotKey(expectedOwnerKey));
        req.onsuccess = () => {
          const result = req.result as OfflineVaultSnapshot | undefined;
          db.close();
          if (
            !result ||
            result.version !== 1 ||
            result.ownerKey !== expectedOwnerKey ||
            !Array.isArray(result.items)
          ) {
            resolve(null);
            return;
          }
          resolve(result);
        };
        req.onerror = () => {
          db.close();
          resolve(null);
        };
      } catch {
        db.close();
        resolve(null);
      }
    }
  );

  if (!rawSnapshot) return null;

  if (rawSnapshot.encryptedPayload) {
    if (!options?.e2eeVaultKey) return null;
    const decryptedItems = await decryptSnapshotItems(
      rawSnapshot.encryptedPayload,
      expectedOwnerKey,
      options.e2eeVaultKey
    );
    if (!decryptedItems) return null;
    return {
      version: 1,
      ownerKey: rawSnapshot.ownerKey,
      savedAt: rawSnapshot.savedAt,
      items: decryptedItems,
    };
  }

  // Refuse any stale unencrypted snapshot when reading an E2EE household
  if (options?.isE2eeMode) {
    return null;
  }

  return rawSnapshot;
}

/**
 * Purges ONLY the cached Service Worker HTML shell (`family-vault-pages-v1`)
 * without touching IndexedDB snapshots — used when switching households so
 * offline launches never serve the previous household's cached `/` HTML.
 */
export async function clearOfflinePagesCache(): Promise<void> {
  try {
    if (typeof window !== "undefined" && "caches" in window) {
      await window.caches.delete(OFFLINE_PAGES_CACHE);
    }
  } catch {
    // Best-effort cleanup
  }

  try {
    if (
      typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      navigator.serviceWorker.controller
    ) {
      navigator.serviceWorker.controller.postMessage({
        type: "CLEAR_OFFLINE_CACHE",
      });
    }
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Performs an intentional full-document navigation after changing active
 * household context so in-memory vault state resets cleanly and the Service
 * Worker caches fresh HTML for the new household.
 */
export function reloadToAppPath(pathname: "/" | "/onboarding" | "/login"): void {
  if (typeof window === "undefined") return;
  const targetUrl = new URL(pathname, window.location.origin).toString();
  window.location.href = targetUrl;
}

/**
 * Purges both the IndexedDB vault snapshots and the cached HTML navigation shell
 * (called on Sign Out and E2EE Lock so shared devices never retain private data).
 */
export async function clearOfflineVaultCache(): Promise<void> {
  try {
    const db = await openOfflineDb();
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).clear();
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => {
            db.close();
            resolve();
          };
        } catch {
          db.close();
          resolve();
        }
      });
    }
  } catch {
    // Best-effort cleanup
  }

  await clearOfflinePagesCache();
}

function subscribeOnlineStatus(callback: () => void): () => void {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function getOnlineSnapshot(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine;
}

const getServerOnlineSnapshot = (): boolean => true;

/**
 * SSR-safe reactive online/offline status using React 19 useSyncExternalStore.
 */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribeOnlineStatus,
    getOnlineSnapshot,
    getServerOnlineSnapshot
  );
}

const hebrewTimeFormatter = new Intl.DateTimeFormat("he-IL", {
  hour: "2-digit",
  minute: "2-digit",
});

export function formatSyncClockTime(timestampMs: number | null): string | null {
  if (!timestampMs) return null;
  try {
    return hebrewTimeFormatter.format(new Date(timestampMs));
  } catch {
    return null;
  }
}
