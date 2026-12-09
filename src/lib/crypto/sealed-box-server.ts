import {
  constants,
  createCipheriv,
  createPublicKey,
  publicEncrypt,
  randomBytes,
  type JsonWebKey as NodeJsonWebKey,
} from "node:crypto";

/**
 * Server-side Public-Key Sealed-Box Encryption for Zero-Knowledge E2EE Households
 *
 * Used exclusively by `/api/intake` (1-tap iPhone Share Sheet Shortcut) when a
 * household has opted into Zero-Knowledge E2EE (`encryption_mode = 'e2ee'`).
 *
 * Wire format matches `src/lib/crypto/e2ee-client.ts` byte-for-byte:
 * - Ephemeral 32-byte AES-256 key (`epk`) generated per intake request.
 * - Item JSON payload encrypted with `epk` via AES-256-GCM (AAD: `e2ee-item:v1:<householdId>`),
 *   formatted as `e2ee:v1:<iv_b64url>:<ciphertext_plus_tag_b64url>`.
 * - Optional attachment bytes encrypted with `epk` via AES-256-GCM (AAD: `e2ee-att:v1:<householdId>`),
 *   stored as raw `ciphertext || authTag` (16 bytes) matching Web Crypto `subtle.encrypt`.
 * - `epk` wrapped using the household's `e2ee_public_key_jwk` via RSA-OAEP-256.
 *
 * Once this function returns, `epk` is discarded and the server mathematically
 * CANNOT decrypt the item or attachment it just saved.
 */

const E2EE_PAYLOAD_PREFIX = "e2ee:v1:";
const AES_IV_BYTES = 12;

function encryptAesGcmWebCryptoCompat(
  plaintext: Buffer,
  key: Buffer,
  aad: string
): { iv: Buffer; ciphertextWithTag: Buffer } {
  const iv = randomBytes(AES_IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Web Crypto AES-GCM appends the 16-byte authentication tag directly to the ciphertext
  return { iv, ciphertextWithTag: Buffer.concat([encrypted, tag]) };
}

export function sealPayloadForE2eeHousehold(params: {
  householdId: string;
  publicKeyJwk: Record<string, unknown>;
  payload: Record<string, unknown>;
  attachmentBytes?: Buffer | null;
}): {
  e2eePayload: string;
  e2eeSealedKey: string;
  encryptedAttachment?: {
    bytes: Buffer;
    ivB64Url: string;
  };
} {
  const epk = randomBytes(32);

  try {
    const publicKey = createPublicKey({
      key: params.publicKeyJwk as NodeJsonWebKey,
      format: "jwk",
    });

    const sealedKeyBuf = publicEncrypt(
      {
        key: publicKey,
        padding: constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: "sha256",
      },
      epk
    );

    const itemEnc = encryptAesGcmWebCryptoCompat(
      Buffer.from(JSON.stringify(params.payload), "utf8"),
      epk,
      `e2ee-item:v1:${params.householdId}`
    );

    const e2eePayload = `${E2EE_PAYLOAD_PREFIX}${itemEnc.iv.toString(
      "base64url"
    )}:${itemEnc.ciphertextWithTag.toString("base64url")}`;

    let encryptedAttachment: { bytes: Buffer; ivB64Url: string } | undefined;
    if (params.attachmentBytes && params.attachmentBytes.byteLength > 0) {
      const attEnc = encryptAesGcmWebCryptoCompat(
        params.attachmentBytes,
        epk,
        `e2ee-att:v1:${params.householdId}`
      );
      encryptedAttachment = {
        bytes: attEnc.ciphertextWithTag,
        ivB64Url: attEnc.iv.toString("base64url"),
      };
    }

    return {
      e2eePayload,
      e2eeSealedKey: sealedKeyBuf.toString("base64url"),
      encryptedAttachment,
    };
  } finally {
    epk.fill(0);
  }
}
