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

export async function saveHouseholdVaultKey(
  householdId: string,
  key: CryptoKey
): Promise<boolean> {
  const db = await openKeystoreDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(key, householdId);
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
  householdId: string
): Promise<CryptoKey | null> {
  const db = await openKeystoreDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(householdId);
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

export async function clearHouseholdVaultKey(householdId: string): Promise<void> {
  const db = await openKeystoreDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(householdId);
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
 * Temporarily stashes a `#vk=<base64url>` fragment from an E2EE spouse invite
 * link in tab-scoped `sessionStorage` so it survives the Google OAuth redirect,
 * then clears it immediately once imported into IndexedDB.
 */
export function stashPendingInviteVaultKey(
  householdId: string,
  rawKeyB64Url: string
): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      PENDING_FRAGMENT_KEY,
      JSON.stringify({ householdId, rawKeyB64Url })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function consumePendingInviteVaultKey(
  householdId: string
): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_FRAGMENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      householdId?: string;
      rawKeyB64Url?: string;
    };
    if (parsed.householdId === householdId && parsed.rawKeyB64Url) {
      window.sessionStorage.removeItem(PENDING_FRAGMENT_KEY);
      return parsed.rawKeyB64Url;
    }
    return null;
  } catch {
    return null;
  }
}

export function extractVaultKeyFromWindowHash(): string | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash || "";
  const match = hash.match(/(?:^#|&)vk=([A-Za-z0-9_-]{32,128})(?:&|$)/);
  return match ? match[1] : null;
}
