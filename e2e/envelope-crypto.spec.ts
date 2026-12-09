import { expect, test } from "@playwright/test";
import { randomBytes } from "node:crypto";
import {
  decryptBytesAesGcm,
  decryptSecretString,
  decryptVaultMetadataSecrets,
  encryptSecretString,
  encryptVaultMetadataSecrets,
  generateWrappedHouseholdDek,
  isEncryptedEnvelopeValue,
  parseMasterKey,
  unwrapHouseholdDek,
} from "../src/lib/crypto/envelope";

test.describe("Option 1 Envelope Encryption (AES-256-GCM)", () => {
  test("parses hex, base64, base64url, and passphrase master keys cleanly", () => {
    const raw32 = randomBytes(32);

    const fromHex = parseMasterKey(raw32.toString("hex"));
    expect(fromHex?.equals(raw32)).toBe(true);

    const fromBase64 = parseMasterKey(raw32.toString("base64"));
    expect(fromBase64?.equals(raw32)).toBe(true);

    const fromBase64Url = parseMasterKey(raw32.toString("base64url"));
    expect(fromBase64Url?.equals(raw32)).toBe(true);

    const fromPassphraseA = parseMasterKey("my-super-secret-family-vault-passphrase");
    const fromPassphraseB = parseMasterKey("my-super-secret-family-vault-passphrase");
    expect(fromPassphraseA).not.toBeNull();
    expect(fromPassphraseA?.length).toBe(32);
    expect(fromPassphraseA?.equals(fromPassphraseB!)).toBe(true);

    expect(parseMasterKey("")).toBeNull();
    expect(parseMasterKey("too-short")).toBeNull();
  });

  test("wraps and unwraps per-household DEKs with AAD household binding", () => {
    const masterKey = randomBytes(32);
    const wrongMasterKey = randomBytes(32);
    const householdA = "11111111-1111-4111-8111-111111111111";
    const householdB = "22222222-2222-4222-8222-222222222222";

    const { dek, wrappedDek } = generateWrappedHouseholdDek(
      householdA,
      masterKey
    );
    expect(dek.length).toBe(32);
    expect(isEncryptedEnvelopeValue(wrappedDek)).toBe(true);

    // Valid unwrap
    const unwrapped = unwrapHouseholdDek(wrappedDek, householdA, masterKey);
    expect(unwrapped.equals(dek)).toBe(true);

    // Cross-household transplant MUST fail AAD authentication
    expect(() =>
      unwrapHouseholdDek(wrappedDek, householdB, masterKey)
    ).toThrow();

    // Wrong master key MUST fail even after valid unwrap cached DEK
    expect(() =>
      unwrapHouseholdDek(wrappedDek, householdA, wrongMasterKey)
    ).toThrow();
  });

  test("encrypts and decrypts secret metadata fields and Hebrew notes with unique IVs", () => {
    const masterKey = randomBytes(32);
    const householdId = "33333333-3333-4333-8333-333333333333";
    const { dek } = generateWrappedHouseholdDek(householdId, masterKey);

    const plainMetadata = {
      originalAmount: 500,
      remainingBalance: 350,
      currency: "ILS",
      cardCode: "BM-9942-8812-3310",
      pinCode: "4829",
      receiptNumber: "INV-2026-7741",
      referenceNumber: "POL-881234",
      branch: "עזריאלי תל אביב",
    };

    const encrypted = encryptVaultMetadataSecrets(
      plainMetadata,
      dek,
      householdId
    );

    // Sensitive fields MUST be opaque enc:v1: ciphertexts
    expect(isEncryptedEnvelopeValue(encrypted.cardCode)).toBe(true);
    expect(isEncryptedEnvelopeValue(encrypted.pinCode)).toBe(true);
    expect(isEncryptedEnvelopeValue(encrypted.receiptNumber)).toBe(true);
    expect(isEncryptedEnvelopeValue(encrypted.referenceNumber)).toBe(true);
    expect(encrypted.cardCode).not.toContain("BM-9942");

    // Non-secret fields stay searchable/summable in DB
    expect(encrypted.originalAmount).toBe(500);
    expect(encrypted.remainingBalance).toBe(350);
    expect(encrypted.branch).toBe("עזריאלי תל אביב");

    // Unique random IVs on repeated encryption of identical plaintext
    const encryptedAgain = encryptVaultMetadataSecrets(
      plainMetadata,
      dek,
      householdId
    );
    expect(encryptedAgain.cardCode).not.toBe(encrypted.cardCode);

    // Round-trip decryption restores exact secrets
    const decrypted = decryptVaultMetadataSecrets(encrypted, dek, householdId);
    expect(decrypted).toEqual(plainMetadata);

    // Hebrew notes round-trip
    const note = "שובר יום הולדת מאמא — בתוקף עד סוף השנה 🎉";
    const encryptedNote = encryptSecretString(note, dek, householdId, "notes");
    expect(isEncryptedEnvelopeValue(encryptedNote)).toBe(true);
    expect(decryptSecretString(encryptedNote, dek, householdId, "notes")).toBe(
      note
    );
  });

  test("rejects tampered ciphertext, cross-column swap, and cross-household transplant", () => {
    const masterKey = randomBytes(32);
    const householdA = "44444444-4444-4444-8444-444444444444";
    const householdB = "55555555-5555-4555-8555-555555555555";
    const { dek: dekA } = generateWrappedHouseholdDek(householdA, masterKey);
    const { dek: dekB } = generateWrappedHouseholdDek(householdB, masterKey);

    const encryptedCode = encryptSecretString(
      "SECRET-CARD-1234",
      dekA,
      householdA,
      "cardCode"
    ) as string;

    // Cross-column swap (cardCode ciphertext placed in pinCode) fails AAD check
    expect(
      decryptSecretString(encryptedCode, dekA, householdA, "pinCode")
    ).toBeUndefined();

    // Cross-household transplant fails both key and AAD check
    expect(
      decryptSecretString(encryptedCode, dekB, householdB, "cardCode")
    ).toBeUndefined();

    // Tampered ciphertext byte fails GCM auth tag
    const parts = encryptedCode.split(":");
    const tamperedPayload =
      parts[4].slice(0, -2) + (parts[4].endsWith("AA") ? "BB" : "AA");
    const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:${parts[3]}:${tamperedPayload}`;
    expect(() =>
      decryptBytesAesGcm(tampered, dekA, `${householdA}:cardCode`)
    ).toThrow();
    expect(
      decryptSecretString(tampered, dekA, householdA, "cardCode")
    ).toBeUndefined();
  });

  test("preserves backward-compatible legacy plaintext reads and graceful no-key fallback", () => {
    const masterKey = randomBytes(32);
    const householdId = "66666666-6666-4666-8666-666666666666";
    const { dek } = generateWrappedHouseholdDek(householdId, masterKey);

    // Legacy plaintext rows (before envelope encryption) read cleanly even when DEK is active
    const legacyMeta = {
      cardCode: "LEGACY-PLAIN-999",
      pinCode: "1234",
      remainingBalance: 100,
    };
    expect(decryptVaultMetadataSecrets(legacyMeta, dek, householdId)).toEqual(
      legacyMeta
    );
    expect(
      decryptSecretString("הערה ישנה בטקסט רגיל", dek, householdId, "notes")
    ).toBe("הערה ישנה בטקסט רגיל");

    // When VAULT_MASTER_KEY is unset (dek === null), plaintext passes through safely
    expect(
      encryptVaultMetadataSecrets(legacyMeta, null, householdId)
    ).toEqual(legacyMeta);

    // Encrypted value with missing DEK never leaks raw ciphertext to the UI
    const encryptedCode = encryptSecretString(
      "SECRET-999",
      dek,
      householdId,
      "cardCode"
    );
    expect(
      decryptSecretString(encryptedCode, null, householdId, "cardCode")
    ).toBeUndefined();
  });
});
