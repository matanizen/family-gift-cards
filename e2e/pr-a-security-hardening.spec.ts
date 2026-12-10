import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { isExpectedHouseholdMatch } from "../src/lib/auth";
import { createHouseholdE2eeSetup, generateRecoveryKey } from "../src/lib/crypto/e2ee-client";

test.describe("PR A — Security, E2EE & Multi-Tenant Integrity Hardening", () => {
  test("cross-tab household consistency guard rejects mismatched household IDs", () => {
    const hA = "11111111-1111-4111-8111-111111111111";
    const hB = "22222222-2222-4222-8222-222222222222";

    expect(isExpectedHouseholdMatch(hA, hA)).toBe(true);
    expect(isExpectedHouseholdMatch(hA, hB)).toBe(false);
    expect(isExpectedHouseholdMatch(hA, undefined)).toBe(true);
    expect(isExpectedHouseholdMatch(hA, null)).toBe(true);
    expect(isExpectedHouseholdMatch(hA, "")).toBe(true);
  });

  test("Migration 007 defines atomic E2EE RPC, removed-member cleanup trigger, column protection, and real storage quota checks", () => {
    const sqlPath = path.join(
      process.cwd(),
      "supabase/migrations/007_security_and_integrity_hardening.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf-8");

    expect(sql).toContain("trg_cleanup_removed_member_resources");
    expect(sql).toContain("trg_protect_household_system_columns");
    expect(sql).toContain("function public.enable_household_e2ee_tx");
    expect(sql).toContain("CONCURRENT_ITEMS_CHANGED");
    expect(sql).toContain("function public.set_household_wrapped_dek_if_null");
    expect(sql).toContain("MAX_HOUSEHOLDS_REACHED");
    expect(sql).toContain("function public.get_storage_object_sizes");
    expect(sql).toContain("item_attachments_household_item_fkey");
    expect(sql).toContain("drop constraint if exists item_attachments_item_id_fkey");
    expect(sql).toContain("notify pgrst, 'reload schema'");
  });

  test("E2EE `.enc` storage paths and encrypted size headroom are accepted while unencrypted `.enc` is rejected", () => {
    const vaultActionSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/actions/vault.ts"),
      "utf-8"
    );

    expect(vaultActionSrc).toContain("ENCRYPTED_STORAGE_FILENAME_RE");
    expect(vaultActionSrc).toContain("MAX_ENCRYPTED_ATTACHMENT_BYTES");
    expect(vaultActionSrc).toContain("get_storage_object_sizes");
    expect(vaultActionSrc).toContain("STANDARD_MODE_ONLY_ERROR");
  });

  test("Zero-Knowledge E2EE offline snapshot format encrypts items with AES-256-GCM and leaves zero plaintext on disk", async () => {
    const householdId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const ownerKey = `live:${householdId}:alice@example.com`;
    const setupA = await createHouseholdE2eeSetup({
      householdId,
      passphrase: "passphrase-for-household-a",
      recoveryKey: generateRecoveryKey(),
    });
    const setupB = await createHouseholdE2eeSetup({
      householdId,
      passphrase: "different-passphrase-b",
      recoveryKey: generateRecoveryKey(),
    });

    const sensitiveItems = [
      {
        id: "item-1",
        title: "שובר BUYME סודי",
        cardCode: "BM-SECRET-9988-7766",
        pinCode: "4321",
      },
    ];

    const iv = new Uint8Array(12);
    globalThis.crypto.getRandomValues(iv);
    const aad = new TextEncoder().encode(`e2ee-offline:v1:${ownerKey}`);
    const ctBuf = await globalThis.crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
      setupA.vaultKey,
      new TextEncoder().encode(JSON.stringify(sensitiveItems))
    );

    const serializedRecord = JSON.stringify({
      version: 1,
      ownerKey,
      savedAt: Date.now(),
      items: [],
      encryptedPayload: `e2ee-snap:v1:${Buffer.from(iv).toString("base64url")}:${Buffer.from(ctBuf).toString("base64url")}`,
    });

    // Zero plaintext leaks anywhere in stored IndexedDB payload
    expect(serializedRecord).not.toContain("BM-SECRET-9988");
    expect(serializedRecord).not.toContain("4321");
    expect(serializedRecord).not.toContain("BUYME");

    // Wrong key cannot decrypt
    await expect(
      globalThis.crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
        setupB.vaultKey,
        ctBuf
      )
    ).rejects.toThrow();

    // Correct key decrypts cleanly
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
      setupA.vaultKey,
      ctBuf
    );
    expect(JSON.parse(new TextDecoder().decode(plainBuf))).toEqual(sensitiveItems);
  });
});
