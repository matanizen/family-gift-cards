import { expect, test } from "@playwright/test";
import {
  createHouseholdE2eeSetup,
  decryptAttachmentBytes,
  decryptSealedVaultItemPayload,
  decryptVaultItemPayload,
  encryptAttachmentBytes,
  encryptVaultItemPayload,
  generateRecoveryKey,
  unlockVaultFromFragmentKey,
  unlockVaultWithPassphrase,
  unlockVaultWithRecoveryKey,
  unsealEphemeralKey,
  unwrapHouseholdRsaPrivateKey,
  verifyVaultKey,
} from "../src/lib/crypto/e2ee-client";
import { sealPayloadForE2eeHousehold } from "../src/lib/crypto/sealed-box-server";

test.describe("Phase 5C — Hybrid Zero-Knowledge E2EE (Web Crypto + Server Sealed Box)", () => {
  test("creates household E2EE keys and unlocks via passphrase, 24-char recovery key, and #vk= fragment", async () => {
    const householdId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const otherHouseholdId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const passphrase = "משפט-סודי-לכספת-המשפחתית-2026!";
    const recoveryKey = generateRecoveryKey();

    // Format: 6 groups of 4 unambiguous chars separated by dashes
    expect(recoveryKey).toMatch(/^[2-9A-Z]{4}(-[2-9A-Z]{4}){5}$/);

    const { bundle, vaultKey, rawKeyB64Url } = await createHouseholdE2eeSetup({
      householdId,
      passphrase,
      recoveryKey,
    });

    expect(await verifyVaultKey(vaultKey, bundle.keyVerifier, householdId)).toBe(
      true
    );
    expect(
      await verifyVaultKey(vaultKey, bundle.keyVerifier, otherHouseholdId)
    ).toBe(false);

    // 1. Unlock with passphrase
    const byPass = await unlockVaultWithPassphrase({
      householdId,
      passphrase,
      bundle,
    });
    expect(byPass.rawKeyB64Url).toBe(rawKeyB64Url);

    // Wrong passphrase MUST throw
    await expect(
      unlockVaultWithPassphrase({
        householdId,
        passphrase: "wrong-passphrase-123",
        bundle,
      })
    ).rejects.toThrow();

    // 2. Unlock with recovery key (tolerates lowercase and spaces/no dashes)
    const messyRecovery = recoveryKey.toLowerCase().replace(/-/g, " ");
    const byRecovery = await unlockVaultWithRecoveryKey({
      householdId,
      recoveryKey: messyRecovery,
      bundle,
    });
    expect(byRecovery.rawKeyB64Url).toBe(rawKeyB64Url);

    // Wrong recovery key MUST throw
    await expect(
      unlockVaultWithRecoveryKey({
        householdId,
        recoveryKey: generateRecoveryKey(),
        bundle,
      })
    ).rejects.toThrow();

    // 3. Unlock from `#vk=` WhatsApp invite fragment
    const byFragment = await unlockVaultFromFragmentKey({
      householdId,
      rawKeyB64Url,
      keyVerifier: bundle.keyVerifier,
    });
    expect(
      await verifyVaultKey(byFragment, bundle.keyVerifier, householdId)
    ).toBe(true);
  });

  test("encrypts & decrypts Hebrew vault items and .enc attachments with AAD & tamper protection", async () => {
    const householdId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const wrongHouseholdId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const { vaultKey } = await createHouseholdE2eeSetup({
      householdId,
      passphrase: "strong-family-passphrase",
      recoveryKey: generateRecoveryKey(),
    });

    const sampleItem = {
      title: "BUYME שובר יום הולדת",
      merchantOrIssuer: "BUYME",
      notes: "מתנה מההורים — לשמור למסעדה",
      tags: ["מתנה", "מסעדות"],
      metadata: {
        originalAmount: 400,
        remainingBalance: 250,
        currency: "ILS" as const,
        cardCode: "BM-7721-9043-1188",
        pinCode: "9182",
      },
    };

    const payload = await encryptVaultItemPayload(
      sampleItem,
      vaultKey,
      householdId
    );
    expect(payload.startsWith("e2ee:v1:")).toBe(true);
    expect(payload).not.toContain("BUYME");
    expect(payload).not.toContain("BM-7721");

    const decrypted = await decryptVaultItemPayload(
      payload,
      vaultKey,
      householdId
    );
    expect(decrypted.title).toBe(sampleItem.title);
    expect(decrypted.merchantOrIssuer).toBe(sampleItem.merchantOrIssuer);
    expect(decrypted.notes).toBe(sampleItem.notes);
    expect(decrypted.tags).toEqual(sampleItem.tags);
    expect(decrypted.metadata).toEqual(sampleItem.metadata);

    // Cross-household AAD transplant MUST fail
    await expect(
      decryptVaultItemPayload(payload, vaultKey, wrongHouseholdId)
    ).rejects.toThrow();

    // Binary attachment `.enc` round-trip
    const fakePdfBytes = new Uint8Array([
      0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 10, 20, 30, 40, 50,
    ]);
    const { encryptedBytes, ivB64Url } = await encryptAttachmentBytes(
      fakePdfBytes,
      vaultKey,
      householdId
    );
    expect(encryptedBytes.byteLength).toBe(fakePdfBytes.byteLength + 16); // +16B GCM auth tag

    const decryptedBytes = await decryptAttachmentBytes({
      encryptedBytes,
      ivB64Url,
      key: vaultKey,
      householdId,
    });
    expect(Array.from(decryptedBytes)).toEqual(Array.from(fakePdfBytes));

    // Tampering with 1 byte MUST fail GCM authentication
    const tampered = new Uint8Array(encryptedBytes);
    tampered[0] ^= 0xff;
    await expect(
      decryptAttachmentBytes({
        encryptedBytes: tampered,
        ivB64Url,
        key: vaultKey,
        householdId,
      })
    ).rejects.toThrow();
  });

  test("server Node.js Public-Key Sealed Box (/api/intake) unseals cleanly in client Web Crypto", async () => {
    const householdId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const { bundle, vaultKey } = await createHouseholdE2eeSetup({
      householdId,
      passphrase: "sealed-box-interop-passphrase",
      recoveryKey: generateRecoveryKey(),
    });

    const intakePayload = {
      v: 1,
      title: "שובר זארה מהאייפון",
      merchantOrIssuer: "ZARA",
      notes: "נשלח ב-1-Tap Share Sheet",
      tags: ["אופנה"],
      metadata: {
        originalAmount: 300,
        remainingBalance: 300,
        currency: "ILS",
        cardCode: "ZARA-5544-3322",
      },
    };
    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7]);

    // 1. Server seals item + attachment using ONLY the household's public RSA JWK
    const sealed = sealPayloadForE2eeHousehold({
      householdId,
      publicKeyJwk: bundle.publicKeyJwk as Record<string, unknown>,
      payload: intakePayload,
      attachmentBytes: fakeJpeg,
    });

    expect(sealed.e2eePayload.startsWith("e2ee:v1:")).toBe(true);
    expect(sealed.e2eePayload).not.toContain("ZARA-5544");
    expect(sealed.encryptedAttachment).toBeDefined();

    // 2. Client unwraps household RSA private key & unseals both item and attachment
    const rsaPrivateKey = await unwrapHouseholdRsaPrivateKey({
      wrappedPrivateKey: bundle.wrappedPrivateKey,
      vaultKey,
      householdId,
    });

    const unsealedItem = await decryptSealedVaultItemPayload({
      e2eePayload: sealed.e2eePayload,
      e2eeSealedKey: sealed.e2eeSealedKey,
      rsaPrivateKey,
      householdId,
    });
    expect(unsealedItem).toEqual(intakePayload);

    const epk = await unsealEphemeralKey(sealed.e2eeSealedKey, rsaPrivateKey);
    const unsealedAttBytes = await decryptAttachmentBytes({
      encryptedBytes: new Uint8Array(sealed.encryptedAttachment!.bytes),
      ivB64Url: sealed.encryptedAttachment!.ivB64Url,
      key: epk,
      householdId,
    });
    expect(Array.from(unsealedAttBytes)).toEqual(Array.from(fakeJpeg));
  });
});
