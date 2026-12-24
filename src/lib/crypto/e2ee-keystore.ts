"use client";

/**
 * IndexedDB Keystore for Zero-Knowledge E2EE Household Vault Keys.
 *
 * Stores non-extractable `CryptoKey` objects directly via IndexedDB structured
 * cloning (keyed by `householdId`) so iPhone PWA reopens unlock seamlessly
 * without raw key bytes ever touching `localStorage`, cookies, or the server.
 */

const DB_NAME = "family-vault-e2ee-keystore-v1";
const STORE_NAME = "household_keys";
const DB_VERSION = 1;
const PENDING_FRAGMENT_KEY = "fv_pending_e2ee_vk";

function openKeystoreDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function buildKeystoreId(householdId: string, userScope?: string | null): string {
  const normalizedUser = userScope?.trim().toLowerCase();
  return normalizedUser ? `${normalizedUser}:${householdId}` : householdId;
}

export async function saveHouseholdVaultKey(
  householdId: string,
  key: CryptoKey,
  userScope?: string | null
): Promise<boolean> {
  const db = await openKeystoreDb();
  if (!db) return false;
  const scopedKey = buildKeystoreId(householdId, userScope);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(key, scopedKey);
      // Remove any legacy unscoped entry so another account on this device cannot inherit it
      if (scopedKey !== householdId) {
        store.delete(householdId);
      }
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadHouseholdVaultKey(
  householdId: string,
  userScope?: string | null
): Promise<CryptoKey | null> {
  const db = await openKeystoreDb();
  if (!db) return null;
  const scopedKey = buildKeystoreId(householdId, userScope);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(scopedKey);
      req.onsuccess = () => {
        db.close();
        const val = req.result;
        resolve(val instanceof CryptoKey ? val : null);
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

export async function clearHouseholdVaultKey(
  householdId: string,
  userScope?: string | null
): Promise<void> {
  const db = await openKeystoreDb();
  if (!db) return;
  const scopedKey = buildKeystoreId(householdId, userScope);
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.delete(scopedKey);
      if (scopedKey !== householdId) {
        store.delete(householdId);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * Purges ALL cached E2EE Household Vault Keys from IndexedDB (called on Sign Out
 * so shared devices/iPads never retain decryption keys for signed-out accounts).
 */
export async function clearAllHouseholdVaultKeys(): Promise<void> {
  const db = await openKeystoreDb();
  if (!db) return;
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

export function clearPendingInviteVaultKey(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(PENDING_FRAGMENT_KEY);
  } catch {
    // Ignore storage errors
  }
}

const PENDING_FRAGMENT_TTL_MS = 10 * 60 * 1000;

interface PendingFragmentRecord {
  householdId?: string;
  rawKeyB64Url?: string;
  expiresAt?: number;
}

function readValidPendingFragment(
  householdId: string
): PendingFragmentRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_FRAGMENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingFragmentRecord;
    // Fail closed: legacy records without a finite `expiresAt` or past TTL are
    // immediately purged so raw vault keys never linger indefinitely.
    if (
      typeof parsed.expiresAt !== "number" ||
      !Number.isFinite(parsed.expiresAt) ||
      Date.now() > parsed.expiresAt
    ) {
      window.sessionStorage.removeItem(PENDING_FRAGMENT_KEY);
      return null;
    }
    if (parsed.householdId === householdId && parsed.rawKeyB64Url) {
      return parsed;
    }
    return null;
  } catch {
    try {
      window.sessionStorage.removeItem(PENDING_FRAGMENT_KEY);
    } catch {
      // Ignore storage errors
    }
    return null;
  }
}

/**
 * Temporarily stashes a legacy `#vk=<base64url>` fragment in tab-scoped
 * `sessionStorage` with a short 10-minute TTL so it survives the Google OAuth
 * redirect, then clears it immediately once imported into IndexedDB.
 */
export function stashPendingInviteVaultKey(
  householdId: string,
  rawKeyB64Url: string
): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      PENDING_FRAGMENT_KEY,
      JSON.stringify({
        householdId,
        rawKeyB64Url,
        expiresAt: Date.now() + PENDING_FRAGMENT_TTL_MS,
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function hasPendingInviteVaultKey(householdId: string): boolean {
  return Boolean(readValidPendingFragment(householdId));
}

export function consumePendingInviteVaultKey(
  householdId: string
): string | null {
  const valid = readValidPendingFragment(householdId);
  if (!valid?.rawKeyB64Url) return null;
  clearPendingInviteVaultKey();
  return valid.rawKeyB64Url;
}

export function extractVaultKeyFromWindowHash(): string | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash || "";
  const match = hash.match(/(?:^#|&)vk=([A-Za-z0-9_-]{32,128})(?:&|$)/);
  return match ? match[1] : null;
}
