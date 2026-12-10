import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from "node:crypto";

/**
 * Option 1: Application-Layer Envelope Encryption (AES-256-GCM)
 *
 * Protects sensitive vault secrets (`cardCode`, `pinCode`, `receiptNumber`,
 * `referenceNumber`, `notes`) inside PostgreSQL so a Supabase DB dump,
 * leaked backup, or Supabase Dashboard view only sees opaque ciphertext:
 *   `enc:v1:<iv_b64url>:<tag_b64url>:<ciphertext_b64url>`
 *
 * Key hierarchy:
 * - `VAULT_MASTER_KEY` (KEK): 32-byte secret stored ONLY in Vercel / server env,
 *   never inside Supabase.
 * - Per-household DEK (`households.wrapped_dek`): unique random 32-byte key
 *   encrypted with `VAULT_MASTER_KEY` + AAD `"household-dek:v1:<householdId>"`.
 * - Field values: encrypted with the household's DEK + AAD `"<householdId>:<field>"`
 *   preventing ciphertext transplantation across households or columns.
 *
 * Backward compatibility:
 * - Legacy plaintext rows (without `enc:v1:` prefix) are returned transparently
 *   on read and automatically encrypted on next write.
 * - If `VAULT_MASTER_KEY` is unset (e.g., local demo mode), operations degrade
 *   gracefully to plaintext pass-through without crashing.
 */

const CIPHERTEXT_PREFIX = "enc:v1:";
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const KEY_LENGTH_BYTES = 32;
const DEK_CACHE_MAX = 256;

const SECRET_METADATA_FIELDS = [
  "cardCode",
  "pinCode",
  "receiptNumber",
  "referenceNumber",
] as const;

let cachedMasterKeyRaw: string | null = null;
let cachedMasterKeyBuf: Buffer | null = null;
const dekCache = new Map<string, Buffer>();

export function parseMasterKey(rawKey: string | undefined): Buffer | null {
  const trimmed = rawKey?.trim();
  if (!trimmed) return null;

  // 1. 64-character hex string -> 32 raw bytes
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }

  // 2. Base64 or Base64URL encoding of exactly 32 raw bytes
  const normalizedB64 = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  if (/^[A-Za-z0-9+/]+=*$/.test(normalizedB64)) {
    const decoded = Buffer.from(normalizedB64, "base64");
    if (decoded.length === KEY_LENGTH_BYTES) {
      return decoded;
    }
  }

  // 3. High-entropy passphrase (>= 16 chars) -> deterministic HKDF-SHA256 32-byte key
  if (trimmed.length >= 16) {
    return Buffer.from(
      hkdfSync(
        "sha256",
        Buffer.from(trimmed, "utf8"),
        Buffer.from("family-vault-kek-salt-v1", "utf8"),
        Buffer.from("family-vault-master-kek-v1", "utf8"),
        KEY_LENGTH_BYTES
      )
    );
  }

  console.warn(
    "[envelope-crypto] VAULT_MASTER_KEY is too short (use `openssl rand -base64 32`). Envelope encryption disabled."
  );
  return null;
}

export function getMasterKey(): Buffer | null {
  const raw = process.env.VAULT_MASTER_KEY?.trim() ?? "";
  if (!raw) return null;
  if (cachedMasterKeyRaw === raw && cachedMasterKeyBuf) {
    return cachedMasterKeyBuf;
  }
  const parsed = parseMasterKey(raw);
  cachedMasterKeyRaw = raw;
  cachedMasterKeyBuf = parsed;
  return parsed;
}

export function isEnvelopeEncryptionConfigured(): boolean {
  return getMasterKey() !== null;
}

export function isEncryptedEnvelopeValue(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(CIPHERTEXT_PREFIX);
}

export function encryptBytesAesGcm(
  plaintext: Buffer,
  key: Buffer,
  aad: string
): string {
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${CIPHERTEXT_PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptBytesAesGcm(
  envelope: string,
  key: Buffer,
  aad: string
): Buffer {
  if (!envelope.startsWith(CIPHERTEXT_PREFIX)) {
    throw new Error("Invalid ciphertext prefix");
  }
  const rest = envelope.slice(CIPHERTEXT_PREFIX.length);
  const parts = rest.split(":");
  if (parts.length !== 3) {
    throw new Error("Malformed envelope ciphertext");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  const data = Buffer.from(dataB64, "base64url");

  if (iv.length !== IV_LENGTH_BYTES || tag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new Error("Invalid IV or auth tag length");
  }

  const decipher = createDecipheriv("aes-256-gcm", key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

export function generateWrappedHouseholdDek(
  householdId: string,
  masterKey: Buffer
): { dek: Buffer; wrappedDek: string } {
  const dek = randomBytes(KEY_LENGTH_BYTES);
  const wrappedDek = encryptBytesAesGcm(
    dek,
    masterKey,
    `household-dek:v1:${householdId}`
  );
  return { dek, wrappedDek };
}

export function unwrapHouseholdDek(
  wrappedDek: string,
  householdId: string,
  masterKey: Buffer
): Buffer {
  const keyFingerprint = createHash("sha256")
    .update(masterKey)
    .digest("base64url")
    .slice(0, 16);
  const cacheKey = `${keyFingerprint}:${householdId}:${wrappedDek}`;
  const cached = dekCache.get(cacheKey);
  if (cached) return cached;

  const dek = decryptBytesAesGcm(
    wrappedDek,
    masterKey,
    `household-dek:v1:${householdId}`
  );
  if (dek.length !== KEY_LENGTH_BYTES) {
    throw new Error("Unwrapped DEK has invalid length");
  }

  if (dekCache.size >= DEK_CACHE_MAX) {
    const oldestKey = dekCache.keys().next().value;
    if (oldestKey) dekCache.delete(oldestKey);
  }
  dekCache.set(cacheKey, dek);
  return dek;
}

export function encryptSecretString(
  value: string | null | undefined,
  dek: Buffer | null,
  householdId: string,
  fieldName: string
): string | null | undefined {
  if (value === null || value === undefined || value === "") return value;
  if (!dek) return value;
  if (value.startsWith(CIPHERTEXT_PREFIX)) return value;
  return encryptBytesAesGcm(
    Buffer.from(value, "utf8"),
    dek,
    `${householdId}:${fieldName}`
  );
}

export function decryptSecretString(
  value: string | null | undefined,
  dek: Buffer | null,
  householdId: string,
  fieldName: string
): string | null | undefined {
  if (value === null || value === undefined || value === "") return value;
  if (!value.startsWith(CIPHERTEXT_PREFIX)) return value;
  if (!dek) {
    // Ciphertext stored in DB but VAULT_MASTER_KEY is missing on this host
    return undefined;
  }
  try {
    const buf = decryptBytesAesGcm(value, dek, `${householdId}:${fieldName}`);
    return buf.toString("utf8");
  } catch (err) {
    console.error(
      `[envelope-crypto] Failed decrypting field "${fieldName}" for household ${householdId}:`,
      err instanceof Error ? err.message : err
    );
    return undefined;
  }
}

export function encryptVaultMetadataSecrets<T extends Record<string, unknown>>(
  metadata: T,
  dek: Buffer | null,
  householdId: string
): T {
  if (!dek) return metadata;
  const next: Record<string, unknown> = { ...metadata };
  for (const field of SECRET_METADATA_FIELDS) {
    const raw = next[field];
    if (typeof raw === "string" && raw.length > 0) {
      next[field] = encryptSecretString(raw, dek, householdId, field);
    }
  }
  return next as T;
}

export function decryptVaultMetadataSecrets<T extends Record<string, unknown>>(
  metadata: T,
  dek: Buffer | null,
  householdId: string
): T {
  const next: Record<string, unknown> = { ...metadata };
  for (const field of SECRET_METADATA_FIELDS) {
    const raw = next[field];
    if (typeof raw === "string" && raw.startsWith(CIPHERTEXT_PREFIX)) {
      const decrypted = decryptSecretString(raw, dek, householdId, field);
      if (decrypted !== undefined) {
        next[field] = decrypted;
      } else {
        delete next[field];
      }
    }
  }
  return next as T;
}

/**
 * Guards against silent secret loss on Edit: if an existing DB field holds
 * `enc:v1:...` ciphertext that could NOT be decrypted with the current `dek`
 * (e.g. during a misconfigured/rotated `VAULT_MASTER_KEY`), and the incoming
 * edit submits an empty value (because the form never received the secret),
 * preserve the original ciphertext rather than wiping it permanently.
 */
export function preserveUndecryptableSecretString(
  incomingValue: string | null | undefined,
  existingCipherValue: unknown,
  dek: Buffer | null,
  householdId: string,
  fieldName: string
): string | null | undefined {
  const incomingEmpty =
    incomingValue === null ||
    incomingValue === undefined ||
    incomingValue.trim() === "";
  if (
    incomingEmpty &&
    isEncryptedEnvelopeValue(existingCipherValue) &&
    decryptSecretString(existingCipherValue, dek, householdId, fieldName) ===
      undefined
  ) {
    return existingCipherValue;
  }
  return incomingValue;
}

export function preserveUndecryptableMetadataSecrets<
  T extends Record<string, unknown>,
>(
  incomingMetadata: T,
  existingMetadata: Record<string, unknown> | null | undefined,
  dek: Buffer | null,
  householdId: string
): T {
  if (!existingMetadata) return incomingMetadata;
  const next: Record<string, unknown> = { ...incomingMetadata };
  for (const field of SECRET_METADATA_FIELDS) {
    const incomingVal =
      typeof next[field] === "string" ? (next[field] as string) : undefined;
    const preserved = preserveUndecryptableSecretString(
      incomingVal,
      existingMetadata[field],
      dek,
      householdId,
      field
    );
    if (typeof preserved === "string" && preserved.length > 0) {
      next[field] = preserved;
    }
  }
  return next as T;
}
