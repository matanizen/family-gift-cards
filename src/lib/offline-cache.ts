"use client";

import { useSyncExternalStore } from "react";
import type { VaultAttachment, VaultItem } from "@/types/vault";

const DB_NAME = "family-vault-offline";
const DB_VERSION = 1;
const STORE_NAME = "snapshots";
const SNAPSHOT_KEY = "vault";

export const OFFLINE_PAGES_CACHE = "family-vault-pages-v1";

export interface OfflineVaultSnapshot {
  version: 1;
  ownerKey: string;
  savedAt: number;
  items: VaultItem[];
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

export async function saveOfflineVaultSnapshot(
  ownerKey: string,
  items: VaultItem[]
): Promise<number | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return null;
  }

  const db = await openOfflineDb();
  if (!db) return null;

  const savedAt = Date.now();
  const payload: OfflineVaultSnapshot = {
    version: 1,
    ownerKey,
    savedAt,
    items: sanitizeItemsForOfflineCache(items),
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(payload, SNAPSHOT_KEY);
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
  expectedOwnerKey: string
): Promise<OfflineVaultSnapshot | null> {
  const db = await openOfflineDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(SNAPSHOT_KEY);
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
  });
}

/**
 * Purges both the IndexedDB vault snapshot and the cached HTML navigation shell
 * (called on Sign Out so shared devices never retain private family data).
 */
export async function clearOfflineVaultCache(): Promise<void> {
  try {
    const db = await openOfflineDb();
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).delete(SNAPSHOT_KEY);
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
