import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  decryptSecretString,
  decryptVaultMetadataSecrets,
  encryptSecretString,
  encryptVaultMetadataSecrets,
  preserveUndecryptableMetadataSecrets,
  preserveUndecryptableSecretString,
} from "../src/lib/crypto/envelope";

test.describe("PR D — Scale, Storage & Race Integrity Hardening", () => {
  test("M9: envelope crypto preserves undecryptable ciphertexts on edit instead of silently wiping them", () => {
    const householdId = "11111111-1111-4111-8111-111111111111";
    const dekA = randomBytes(32);
    const dekB = randomBytes(32); // Wrong / rotated key

    const originalMetadata = {
      originalAmount: 500,
      remainingBalance: 500,
      currency: "ILS",
      cardCode: "SECRET-GIFT-CODE-9988",
      pinCode: "7391",
      redeemUrl: "https://buyme.co.il/secret/123",
    };
    const originalNotes = "מתנה לחתונה מדודה שרה";

    const storedMetadata = encryptVaultMetadataSecrets(
      originalMetadata,
      dekA,
      householdId
    );
    const storedNotes = encryptSecretString(
      originalNotes,
      dekA,
      householdId,
      "notes"
    );

    expect(String(storedMetadata.cardCode)).toMatch(/^enc:v1:/);
    expect(String(storedMetadata.pinCode)).toMatch(/^enc:v1:/);
    expect(String(storedNotes)).toMatch(/^enc:v1:/);

    // Simulate editing the item while host has wrong DEK B (or missing DEK = null)
    // Form didn't receive the secrets, so incoming metadata omits cardCode/pinCode and notes is null
    for (const badDek of [dekB, null] as Array<Buffer | null>) {
      const incomingMetadata: Record<string, unknown> = {
        originalAmount: 500,
        remainingBalance: 400,
        currency: "ILS",
      };

      const guardedMeta = preserveUndecryptableMetadataSecrets(
        incomingMetadata,
        storedMetadata,
        badDek,
        householdId
      );
      const guardedNotes = preserveUndecryptableSecretString(
        null,
        storedNotes,
        badDek,
        householdId,
        "notes"
      );

      // Re-running encrypt must keep the exact original ciphertexts (no double-encryption)
      const savedMeta = encryptVaultMetadataSecrets(
        guardedMeta,
        badDek,
        householdId
      );
      const savedNotes = encryptSecretString(
        guardedNotes,
        badDek,
        householdId,
        "notes"
      );

      expect(savedMeta.cardCode).toBe(storedMetadata.cardCode);
      expect(savedMeta.pinCode).toBe(storedMetadata.pinCode);
      expect(savedNotes).toBe(storedNotes);

      // Once DEK A is restored, all original secrets decrypt cleanly!
      const recoveredMeta = decryptVaultMetadataSecrets(
        savedMeta,
        dekA,
        householdId
      );
      const recoveredNotes = decryptSecretString(
        savedNotes,
        dekA,
        householdId,
        "notes"
      );
      expect(recoveredMeta.cardCode).toBe("SECRET-GIFT-CODE-9988");
      expect(recoveredMeta.pinCode).toBe("7391");
      expect(recoveredNotes).toBe(originalNotes);
    }

    // Explicit non-empty replacement under badDek DOES overwrite with the new value
    const explicitReplacement = preserveUndecryptableSecretString(
      "הערה חדשה",
      storedNotes,
      dekB,
      householdId,
      "notes"
    );
    expect(explicitReplacement).toBe("הערה חדשה");

    // When the valid DEK A IS present, intentionally clearing a secret field clears it normally
    const intentionalClear = preserveUndecryptableSecretString(
      null,
      storedNotes,
      dekA,
      householdId,
      "notes"
    );
    expect(intentionalClear).toBeNull();

    // Verify updateVaultItemAction selects `notes` and calls both preservation helpers
    const vaultActionSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/actions/vault.ts"),
      "utf-8"
    );
    const updateIdx = vaultActionSrc.indexOf("export async function updateVaultItemAction");
    const nextActionIdx = vaultActionSrc.indexOf("export async function registerAttachmentsAction");
    const updateBody = vaultActionSrc.slice(updateIdx, nextActionIdx);
    expect(updateBody).toContain("status, notes, metadata");
    expect(updateBody).toContain("preserveUndecryptableMetadataSecrets(");
    expect(updateBody).toContain("preserveUndecryptableSecretString(");
  });

  test("H8: expiry-reminders cron is paginated, idempotent, bounded-parallel, and always cleans orphan temp files", () => {
    const cronSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/api/cron/expiry-reminders/route.ts"),
      "utf-8"
    );

    expect(cronSrc).toContain("export const maxDuration = 60;");
    expect(cronSrc).toContain('rpc("list_stale_scan_temp_objects"');
    expect(cronSrc).toContain('.in("expires_at", milestoneDates)');
    expect(cronSrc).toContain(".range(offset, offset + PAGE_SIZE - 1)");
    expect(cronSrc).toContain('from("expiry_reminder_dispatches")');
    expect(cronSrc).toContain("runWithConcurrency(householdIds, DISPATCH_CONCURRENCY");

    // Temp file cleanup starts BEFORE the early return when Push/Resend keys are missing
    const cleanupIdx = cronSrc.indexOf("const cleanedTempFilesPromise = cleanupOrphanedScanTempFiles");
    const skipCheckIdx = cronSrc.indexOf("if (!hasPush && !resendKey)");
    expect(cleanupIdx).toBeGreaterThan(-1);
    expect(skipCheckIdx).toBeGreaterThan(cleanupIdx);
  });

  test("M5 & M6: Migration 009 defines idempotency table, stale-temp RPC, atomic invite RPC, and last-admin trigger without duplicate FKs", () => {
    const sql = fs.readFileSync(
      path.join(
        process.cwd(),
        "supabase/migrations/009_scale_and_integrity_hardening.sql"
      ),
      "utf-8"
    );

    expect(sql).toContain("create table if not exists public.expiry_reminder_dispatches");
    expect(sql).toContain("function public.list_stale_scan_temp_objects");
    expect(sql).toContain("function public.redeem_household_invite_tx");
    expect(sql).toContain("for update");
    expect(sql).toContain("trg_prevent_last_admin_removal");
    expect(sql).toContain("LAST_ADMIN_REQUIRED");
    // Guard against PostgREST PGRST201 duplicate FK regressions
    expect(sql).not.toContain("item_attachments_item_id_fkey");

    // MIME-derived canonical extensions in direct-upload.ts
    const uploadSrc = fs.readFileSync(
      path.join(process.cwd(), "src/lib/direct-upload.ts"),
      "utf-8"
    );
    expect(uploadSrc).toContain("MIME_TO_STORAGE_EXT");
    expect(uploadSrc).toContain("return MIME_TO_STORAGE_EXT[mimeType]");

    // household.ts uses atomic invite RPC, catches LAST_ADMIN_REQUIRED, and deletes DB before Storage when service role is available
    const householdSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/actions/household.ts"),
      "utf-8"
    );
    expect(householdSrc).toContain('rpc("redeem_household_invite_tx"');
    expect(householdSrc).toContain("LAST_ADMIN_REQUIRED");

    const delFnIdx = householdSrc.indexOf("export async function deleteHouseholdAction");
    const delFnEnd = householdSrc.indexOf("export async function createHouseholdInviteAction");
    const delBody = householdSrc.slice(delFnIdx, delFnEnd);
    const dbDeleteIdx = delBody.indexOf('.from("households")');
    const postDeleteStorageIdx = delBody.indexOf(
      "if (serviceStorageClient && allPaths.length > 0)"
    );
    expect(dbDeleteIdx).toBeGreaterThan(-1);
    expect(postDeleteStorageIdx).toBeGreaterThan(dbDeleteIdx);
  });

  test("M10: /api/scan consumes AI quota only after payload validation, and /api/intake reports storage quota skip warnings", () => {
    const scanSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/api/scan/route.ts"),
      "utf-8"
    );
    const fileBufferCheckIdx = scanSrc.indexOf("if (!fileBuffer)");
    const quotaConsumeIdx = scanSrc.indexOf("consumeHouseholdAiScanQuota(");
    const geminiCallIdx = scanSrc.indexOf("extractVaultItemWithGemini(");

    expect(fileBufferCheckIdx).toBeGreaterThan(-1);
    expect(quotaConsumeIdx).toBeGreaterThan(fileBufferCheckIdx);
    expect(geminiCallIdx).toBeGreaterThan(quotaConsumeIdx);

    const intakeSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/api/intake/route.ts"),
      "utf-8"
    );
    expect(intakeSrc).toContain("attachmentSkippedForQuota");
    expect(intakeSrc).toContain("warning:");
  });
});
