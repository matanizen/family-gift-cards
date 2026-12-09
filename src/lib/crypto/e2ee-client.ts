"use client";

import type {
  DocumentMetadata,
  GiftCardMetadata,
  StoreCreditMetadata,
  VaultItem,
} from "@/types/vault";

/**
 * Option 2: Hybrid Zero-Knowledge End-to-End Encryption (Client Web Crypto API)
 *
 * Built strictly on native browser Web Crypto API (zero third-party crypto deps):
 * - Household Vault Key (HVK): 256-bit random AES-GCM key.
 * - Passphrase & 24-char Recovery Key wrapping via PBKDF2-SHA256 (310k iters).
 * - RSA-OAEP-256 (2048-bit) keypair so `/api/intake` (iPhone Share Sheet) can
 *   public-key seal incoming vouchers without ever being able to decrypt them.
 * - Item JSON payloads & `.enc` Storage attachments encrypted client-side with
 *   random 12-byte IVs and household-bound AAD.
 */

export const E2EE_PAYLOAD_PREFIX = "e2ee:v1:";
export const E2EE_PLACEHOLDER_TITLE = "פריט מוצפן";
export const E2EE_PLACEHOLDER_MERCHANT = "מוצפן מקצה לקצה";

const PBKDF2_ITERATIONS = 310_000;
const AES_IV_BYTES = 12;
const SALT_BYTES = 16;
const RECOVERY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // 32 unambiguous chars (5 bits/char)

export interface HouseholdE2eeBundle {
  salt: string;
  wrappedKeyPassphrase: string;
  wrappedKeyRecovery: string;
  keyVerifier: string;
  publicKeyJwk: JsonWebKey;
  wrappedPrivateKey: string;
}

export interface DecryptedE2eeItemPayload {
  v: 1;
  title: string;
  merchantOrIssuer: string;
  notes?: string;
  tags: string[];
  metadata: GiftCardMetadata | StoreCreditMetadata | DocumentMetadata;
}

function getSubtle(): SubtleCrypto {
  if (typeof globalThis.crypto === "undefined" || !globalThis.crypto.subtle) {
    throw new Error(
      "הדפדפן אינו תומך בהצפנת Web Crypto (נדרש חיבור HTTPS מאובטח)."
    );
  }
  return globalThis.crypto.subtle;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToBytes(b64url: string): Uint8Array {
  const normalized = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function utf8Encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function utf8Decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/**
 * Generates a 24-character human-readable Recovery Key (120 bits of entropy),
 * formatted as `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`.
 */
export function generateRecoveryKey(): string {
  const random = new Uint8Array(24);
  globalThis.crypto.getRandomValues(random);
  let raw = "";
  for (let i = 0; i < 24; i++) {
    raw += RECOVERY_ALPHABET[random[i] % RECOVERY_ALPHABET.length];
  }
  return raw.match(/.{1,4}/g)?.join("-") ?? raw;
}

export function normalizeRecoveryKey(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

async function deriveWrappingKey(
  secret: string,
  saltBytes: Uint8Array
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const baseKey = await subtle.importKey(
    "raw",
    toArrayBuffer(utf8Encode(secret)),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(saltBytes),
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function aesGcmEncryptEnvelope(
  plaintext: Uint8Array,
  key: CryptoKey,
  aad: string
): Promise<string> {
  const subtle = getSubtle();
  const iv = new Uint8Array(AES_IV_BYTES);
  globalThis.crypto.getRandomValues(iv);
  const encrypted = await subtle.encrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(utf8Encode(aad)),
      tagLength: 128,
    },
    key,
    toArrayBuffer(plaintext)
  );
  return `${E2EE_PAYLOAD_PREFIX}${bytesToBase64Url(iv)}:${bytesToBase64Url(
    new Uint8Array(encrypted)
  )}`;
}

async function aesGcmDecryptEnvelope(
  envelope: string,
  key: CryptoKey,
  aad: string
): Promise<Uint8Array> {
  if (!envelope.startsWith(E2EE_PAYLOAD_PREFIX)) {
    throw new Error("Invalid E2EE envelope prefix");
  }
  const rest = envelope.slice(E2EE_PAYLOAD_PREFIX.length);
  const sep = rest.indexOf(":");
  if (sep <= 0) {
    throw new Error("Malformed E2EE envelope");
  }
  const iv = base64UrlToBytes(rest.slice(0, sep));
  const ciphertext = base64UrlToBytes(rest.slice(sep + 1));
  if (iv.byteLength !== AES_IV_BYTES) {
    throw new Error("Invalid E2EE IV length");
  }

  const subtle = getSubtle();
  const plainBuf = await subtle.decrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(utf8Encode(aad)),
      tagLength: 128,
    },
    key,
    toArrayBuffer(ciphertext)
  );
  return new Uint8Array(plainBuf);
}

export async function importVaultKeyBytes(
  rawBytes: Uint8Array,
  extractable = false
): Promise<CryptoKey> {
  if (rawBytes.byteLength !== 32) {
    throw new Error("Household vault key must be 32 bytes");
  }
  return getSubtle().importKey(
    "raw",
    toArrayBuffer(rawBytes),
    { name: "AES-GCM", length: 256 },
    extractable,
    ["encrypt", "decrypt"]
  );
}

/**
 * Generates all cryptographic key material for enabling Zero-Knowledge E2EE on a household:
 * - Random 256-bit HVK (non-extractable key returned for local IndexedDB persistence)
 * - Passphrase-wrapped HVK + Recovery-Key-wrapped HVK
 * - Key verifier ciphertext
 * - RSA-OAEP-256 keypair (public JWK for `/api/intake`, private PKCS#8 wrapped with HVK)
 */
export async function createHouseholdE2eeSetup(params: {
  householdId: string;
  passphrase: string;
  recoveryKey: string;
}): Promise<{
  bundle: HouseholdE2eeBundle;
  vaultKey: CryptoKey;
  rawKeyB64Url: string;
}> {
  const subtle = getSubtle();
  const rawVaultKey = new Uint8Array(32);
  globalThis.crypto.getRandomValues(rawVaultKey);

  const saltBytes = new Uint8Array(SALT_BYTES);
  globalThis.crypto.getRandomValues(saltBytes);
  const salt = bytesToBase64Url(saltBytes);

  const vaultKey = await importVaultKeyBytes(rawVaultKey, false);

  // 1. Wrap HVK with Passphrase
  const passphraseKek = await deriveWrappingKey(params.passphrase, saltBytes);
  const wrappedKeyPassphrase = await aesGcmEncryptEnvelope(
    rawVaultKey,
    passphraseKek,
    `hvk-passphrase:v1:${params.householdId}`
  );

  // 2. Wrap HVK with 24-char Recovery Key
  const recoverySalt = utf8Encode(`recovery:${salt}`);
  const recoveryKek = await deriveWrappingKey(
    normalizeRecoveryKey(params.recoveryKey),
    recoverySalt
  );
  const wrappedKeyRecovery = await aesGcmEncryptEnvelope(
    rawVaultKey,
    recoveryKek,
    `hvk-recovery:v1:${params.householdId}`
  );

  // 3. Key verifier (proves unlock instantly)
  const keyVerifier = await aesGcmEncryptEnvelope(
    utf8Encode(`family-vault-e2ee-v1:${params.householdId}`),
    vaultKey,
    `hvk-verifier:v1:${params.householdId}`
  );

  // 4. RSA-OAEP-256 keypair for Public-Key Sealed-Box `/api/intake`
  const rsaKeyPair = await subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["encrypt", "decrypt"]
  );
  const publicKeyJwk = await subtle.exportKey("jwk", rsaKeyPair.publicKey);
  const privateKeyPkcs8 = new Uint8Array(
    await subtle.exportKey("pkcs8", rsaKeyPair.privateKey)
  );
  const wrappedPrivateKey = await aesGcmEncryptEnvelope(
    privateKeyPkcs8,
    vaultKey,
    `hvk-rsa-priv:v1:${params.householdId}`
  );

  const rawKeyB64Url = bytesToBase64Url(rawVaultKey);
  // Zero out temporary plaintext buffers best-effort
  rawVaultKey.fill(0);
  privateKeyPkcs8.fill(0);

  return {
    bundle: {
      salt,
      wrappedKeyPassphrase,
      wrappedKeyRecovery,
      keyVerifier,
      publicKeyJwk,
      wrappedPrivateKey,
    },
    vaultKey,
    rawKeyB64Url,
  };
}

export async function verifyVaultKey(
  vaultKey: CryptoKey,
  keyVerifier: string,
  householdId: string
): Promise<boolean> {
  try {
    const plain = await aesGcmDecryptEnvelope(
      keyVerifier,
      vaultKey,
      `hvk-verifier:v1:${householdId}`
    );
    return utf8Decode(plain) === `family-vault-e2ee-v1:${householdId}`;
  } catch {
    return false;
  }
}

export async function unlockVaultWithPassphrase(params: {
  householdId: string;
  passphrase: string;
  bundle: Pick<
    HouseholdE2eeBundle,
    "salt" | "wrappedKeyPassphrase" | "keyVerifier"
  >;
}): Promise<{ vaultKey: CryptoKey; rawKeyB64Url: string }> {
  const saltBytes = base64UrlToBytes(params.bundle.salt);
  const kek = await deriveWrappingKey(params.passphrase, saltBytes);
  const rawVaultKey = await aesGcmDecryptEnvelope(
    params.bundle.wrappedKeyPassphrase,
    kek,
    `hvk-passphrase:v1:${params.householdId}`
  );
  const vaultKey = await importVaultKeyBytes(rawVaultKey, false);
  const ok = await verifyVaultKey(
    vaultKey,
    params.bundle.keyVerifier,
    params.householdId
  );
  if (!ok) {
    rawVaultKey.fill(0);
    throw new Error("סיסמת הכספת שגויה.");
  }
  const rawKeyB64Url = bytesToBase64Url(rawVaultKey);
  rawVaultKey.fill(0);
  return { vaultKey, rawKeyB64Url };
}

export async function unlockVaultWithRecoveryKey(params: {
  householdId: string;
  recoveryKey: string;
  bundle: Pick<
    HouseholdE2eeBundle,
    "salt" | "wrappedKeyRecovery" | "keyVerifier"
  >;
}): Promise<{ vaultKey: CryptoKey; rawKeyB64Url: string }> {
  const recoverySalt = utf8Encode(`recovery:${params.bundle.salt}`);
  const kek = await deriveWrappingKey(
    normalizeRecoveryKey(params.recoveryKey),
    recoverySalt
  );
  const rawVaultKey = await aesGcmDecryptEnvelope(
    params.bundle.wrappedKeyRecovery,
    kek,
    `hvk-recovery:v1:${params.householdId}`
  );
  const vaultKey = await importVaultKeyBytes(rawVaultKey, false);
  const ok = await verifyVaultKey(
    vaultKey,
    params.bundle.keyVerifier,
    params.householdId
  );
  if (!ok) {
    rawVaultKey.fill(0);
    throw new Error("מפתח השחזור אינו תקין.");
  }
  const rawKeyB64Url = bytesToBase64Url(rawVaultKey);
  rawVaultKey.fill(0);
  return { vaultKey, rawKeyB64Url };
}

export async function unlockVaultFromFragmentKey(params: {
  householdId: string;
  rawKeyB64Url: string;
  keyVerifier: string;
}): Promise<CryptoKey> {
  const rawBytes = base64UrlToBytes(params.rawKeyB64Url);
  const vaultKey = await importVaultKeyBytes(rawBytes, false);
  rawBytes.fill(0);
  const ok = await verifyVaultKey(
    vaultKey,
    params.keyVerifier,
    params.householdId
  );
  if (!ok) {
    throw new Error("מפתח הגישה בקישור ההזמנה אינו תואם לכספת זו.");
  }
  return vaultKey;
}

export async function encryptVaultItemPayload(
  item: Pick<
    VaultItem,
    "title" | "merchantOrIssuer" | "notes" | "tags" | "metadata"
  >,
  vaultKey: CryptoKey,
  householdId: string
): Promise<string> {
  const payload: DecryptedE2eeItemPayload = {
    v: 1,
    title: item.title,
    merchantOrIssuer: item.merchantOrIssuer,
    ...(item.notes ? { notes: item.notes } : {}),
    tags: item.tags,
    metadata: item.metadata,
  };
  return aesGcmEncryptEnvelope(
    utf8Encode(JSON.stringify(payload)),
    vaultKey,
    `e2ee-item:v1:${householdId}`
  );
}

export async function decryptVaultItemPayload(
  e2eePayload: string,
  vaultKey: CryptoKey,
  householdId: string
): Promise<DecryptedE2eeItemPayload> {
  const plainBytes = await aesGcmDecryptEnvelope(
    e2eePayload,
    vaultKey,
    `e2ee-item:v1:${householdId}`
  );
  const parsed = JSON.parse(utf8Decode(plainBytes)) as DecryptedE2eeItemPayload;
  if (!parsed || typeof parsed.title !== "string" || !parsed.metadata) {
    throw new Error("Corrupted E2EE item payload");
  }
  return parsed;
}

/**
 * Encrypts raw file bytes (photo / PDF) into an opaque `.enc` AES-256-GCM blob
 * with a fresh random 12-byte IV.
 */
export async function encryptAttachmentBytes(
  plainBytes: ArrayBuffer | Uint8Array,
  vaultKey: CryptoKey,
  householdId: string
): Promise<{ encryptedBytes: Uint8Array; ivB64Url: string }> {
  const subtle = getSubtle();
  const iv = new Uint8Array(AES_IV_BYTES);
  globalThis.crypto.getRandomValues(iv);
  const input =
    plainBytes instanceof Uint8Array
      ? toArrayBuffer(plainBytes)
      : plainBytes;
  const encrypted = await subtle.encrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(utf8Encode(`e2ee-att:v1:${householdId}`)),
      tagLength: 128,
    },
    vaultKey,
    input
  );
  return {
    encryptedBytes: new Uint8Array(encrypted),
    ivB64Url: bytesToBase64Url(iv),
  };
}

/**
 * Decrypts an opaque `.enc` attachment blob back into its original image/PDF bytes.
 */
export async function decryptAttachmentBytes(params: {
  encryptedBytes: ArrayBuffer | Uint8Array;
  ivB64Url: string;
  key: CryptoKey;
  householdId: string;
}): Promise<Uint8Array> {
  const subtle = getSubtle();
  const iv = base64UrlToBytes(params.ivB64Url);
  const input =
    params.encryptedBytes instanceof Uint8Array
      ? toArrayBuffer(params.encryptedBytes)
      : params.encryptedBytes;
  const plainBuf = await subtle.decrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(
        utf8Encode(`e2ee-att:v1:${params.householdId}`)
      ),
      tagLength: 128,
    },
    params.key,
    input
  );
  return new Uint8Array(plainBuf);
}

/**
 * Unwraps the household's RSA-OAEP-256 private key (for unsealing `/api/intake`
 * public-key-sealed items and attachments).
 */
export async function unwrapHouseholdRsaPrivateKey(params: {
  wrappedPrivateKey: string;
  vaultKey: CryptoKey;
  householdId: string;
}): Promise<CryptoKey> {
  const subtle = getSubtle();
  const pkcs8 = await aesGcmDecryptEnvelope(
    params.wrappedPrivateKey,
    params.vaultKey,
    `hvk-rsa-priv:v1:${params.householdId}`
  );
  try {
    return await subtle.importKey(
      "pkcs8",
      toArrayBuffer(pkcs8),
      { name: "RSA-OAEP", hash: "SHA-256" },
      false,
      ["decrypt"]
    );
  } finally {
    pkcs8.fill(0);
  }
}

/**
 * Unseals a one-time ephemeral AES-256 key wrapped by `/api/intake` with the
 * household's RSA-OAEP-256 public key.
 */
export async function unsealEphemeralKey(
  sealedKeyB64Url: string,
  rsaPrivateKey: CryptoKey
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const wrapped = base64UrlToBytes(sealedKeyB64Url);
  const rawEpk = new Uint8Array(
    await subtle.decrypt(
      { name: "RSA-OAEP" },
      rsaPrivateKey,
      toArrayBuffer(wrapped)
    )
  );
  try {
    return await importVaultKeyBytes(rawEpk, false);
  } finally {
    rawEpk.fill(0);
  }
}

/**
 * Unseals an `/api/intake` public-key-sealed item payload using the household's
 * unwrapped RSA private key.
 */
export async function decryptSealedVaultItemPayload(params: {
  e2eePayload: string;
  e2eeSealedKey: string;
  rsaPrivateKey: CryptoKey;
  householdId: string;
}): Promise<DecryptedE2eeItemPayload> {
  const ephemeralKey = await unsealEphemeralKey(
    params.e2eeSealedKey,
    params.rsaPrivateKey
  );
  return decryptVaultItemPayload(
    params.e2eePayload,
    ephemeralKey,
    params.householdId
  );
}
