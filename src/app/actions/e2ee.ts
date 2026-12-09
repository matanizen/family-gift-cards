"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAuthorizedFamilyMember } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  mapDbRowToVaultItem,
  SIGNED_URL_TTL_SECONDS,
  VAULT_STORAGE_BUCKET,
  type AttachmentDbRow,
  type VaultItemDbRow,
} from "@/lib/vault-repository";
import { isValidIsoDate, type VaultItem } from "@/types/vault";

const E2EE_PLACEHOLDER_TITLE = "פריט מוצפן";
const E2EE_PLACEHOLDER_MERCHANT = "מוצפן מקצה לקצה";

const uuidSchema = z.string().uuid("מזהה פריט לא תקין");

const e2eePayloadSchema = z
  .string()
  .min(20)
  .max(200_000)
  .refine(
    (v) => v.startsWith("e2ee:v1:"),
    "פורמט המטען המוצפן אינו תקין."
  );

const enableE2eeSchema = z.object({
  bundle: z.object({
    salt: z.string().min(8).max(128),
    wrappedKeyPassphrase: e2eePayloadSchema,
    wrappedKeyRecovery: e2eePayloadSchema,
    keyVerifier: e2eePayloadSchema,
    publicKeyJwk: z.record(z.string(), z.unknown()),
    wrappedPrivateKey: e2eePayloadSchema,
  }),
  migratedItems: z.array(
    z.object({
      id: uuidSchema,
      e2eePayload: e2eePayloadSchema,
    })
  ),
  migratedAttachments: z.array(
    z.object({
      id: uuidSchema,
      itemId: uuidSchema,
      oldStoragePath: z.string().min(3).max(400),
      newStoragePath: z.string().min(3).max(400),
      encIv: z.string().min(8).max(64),
      fileSizeBytes: z.number().int().min(1),
    })
  ),
});

const createE2eeItemSchema = z.object({
  itemType: z.enum(["gift_card", "store_credit", "document"]),
  expiresAt: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && isValidIsoDate(v) ? v : null)),
  e2eePayload: e2eePayloadSchema,
});

const updateE2eeItemSchema = z.object({
  id: uuidSchema,
  itemType: z.enum(["gift_card", "store_credit", "document"]).optional(),
  status: z.enum(["active", "used", "expired", "archived"]).optional(),
  expiresAt: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) =>
      v === undefined ? undefined : v && isValidIsoDate(v) ? v : null
    ),
  e2eePayload: e2eePayloadSchema,
  removedAttachmentIds: z.array(uuidSchema).max(20).optional(),
});

/**
 * Admin-only helper used by the 1-click Standard -> Zero-Knowledge E2EE Upgrade
 * Wizard to fetch signed download URLs for all unencrypted household attachments
 * so the browser can re-encrypt them into `.enc` blobs client-side.
 */
export async function getAllHouseholdAttachmentSignedUrlsAction(): Promise<{
  attachments?: Array<{
    id: string;
    itemId: string;
    storagePath: string;
    mimeType: string;
    signedUrl: string;
  }>;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized" || auth.member.role !== "admin") {
    return { error: "רק מנהל משפחה יכול להפעיל הצפנה מקצה לקצה." };
  }

  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();

  const { data: rows, error } = await supabase
    .from("item_attachments")
    .select("id, item_id, storage_path, mime_type, is_encrypted")
    .eq("household_id", householdId)
    .eq("is_encrypted", false);

  if (error) {
    console.error("[getAllHouseholdAttachmentSignedUrlsAction] Query failed:", error);
    return { error: "טעינת הקבצים הקיימים לצורך הצפנה נכשלה." };
  }

  if (!rows || rows.length === 0) {
    return { attachments: [] };
  }

  const paths = rows.map((r) => r.storage_path);
  const { data: signedData, error: signErr } = await supabase.storage
    .from(VAULT_STORAGE_BUCKET)
    .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS);

  if (signErr || !signedData) {
    console.error("[getAllHouseholdAttachmentSignedUrlsAction] Sign failed:", signErr);
    return { error: "לא הצלחנו להכין קישורי הורדה לקבצים הקיימים." };
  }

  const urlByPath = new Map<string, string>();
  for (const entry of signedData) {
    if (entry.path && entry.signedUrl) {
      urlByPath.set(entry.path, entry.signedUrl);
    }
  }

  const attachments = rows
    .map((r) => {
      const signedUrl = urlByPath.get(r.storage_path);
      if (!signedUrl) return null;
      return {
        id: r.id as string,
        itemId: r.item_id as string,
        storagePath: r.storage_path as string,
        mimeType: r.mime_type as string,
        signedUrl,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  return { attachments };
}

/**
 * Commits the 1-click upgrade from Standard Mode to Zero-Knowledge E2EE Mode:
 * - Saves the client-wrapped key bundle + RSA public key onto `public.households`
 * - Replaces every migrated item's plaintext columns with placeholders + `e2ee_payload`
 * - Points migrated `item_attachments` rows to their new `.enc` blobs & removes
 *   the old plaintext Storage files.
 */
export async function enableHouseholdE2eeAction(
  input: z.infer<typeof enableE2eeSchema>
): Promise<{ ok?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized" || auth.member.role !== "admin") {
    return { error: "רק מנהל משפחה יכול להפעיל הצפנה מקצה לקצה." };
  }

  if (auth.member.encryptionMode === "e2ee") {
    return { error: "הכספת כבר פועלת במצב הצפנה מקצה לקצה." };
  }

  const parsed = enableE2eeSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error:
        parsed.error.issues[0]?.message ?? "נתוני מפתחות ההצפנה אינם תקינים.",
    };
  }

  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();

  // Validate newStoragePath ownership strictly inside this household
  for (const att of parsed.data.migratedAttachments) {
    const expectedPrefix = `${householdId}/${att.itemId}/`;
    if (
      !att.newStoragePath.startsWith(expectedPrefix) ||
      att.newStoragePath.includes("..")
    ) {
      return { error: "נתיב קובץ מוצפן אינו תקין." };
    }
  }

  // 1. Update every migrated vault item to E2EE ciphertext (clearing plaintext columns)
  for (const item of parsed.data.migratedItems) {
    const { error: itemErr } = await supabase
      .from("vault_items")
      .update({
        title: E2EE_PLACEHOLDER_TITLE,
        merchant_or_issuer: E2EE_PLACEHOLDER_MERCHANT,
        notes: null,
        tags: [],
        metadata: {},
        is_e2ee: true,
        e2ee_payload: item.e2eePayload,
        e2ee_sealed_key: null,
      })
      .eq("id", item.id)
      .eq("household_id", householdId);

    if (itemErr) {
      console.error("[enableHouseholdE2eeAction] Item update failed:", itemErr);
      return { error: "שמירת הפריטים המוצפנים נכשלה. נסה שוב." };
    }
  }

  // 2. Point migrated attachments to `.enc` paths and mark encrypted
  const oldPathsToDelete: string[] = [];
  for (const att of parsed.data.migratedAttachments) {
    const { error: attErr } = await supabase
      .from("item_attachments")
      .update({
        storage_path: att.newStoragePath,
        file_size_bytes: att.fileSizeBytes,
        is_encrypted: true,
        enc_iv: att.encIv,
        enc_sealed_key: null,
      })
      .eq("id", att.id)
      .eq("item_id", att.itemId)
      .eq("household_id", householdId);

    if (attErr) {
      console.error("[enableHouseholdE2eeAction] Attachment update failed:", attErr);
      return { error: "עדכון הקבצים המוצפנים נכשל. נסה שוב." };
    }
    if (att.oldStoragePath !== att.newStoragePath) {
      oldPathsToDelete.push(att.oldStoragePath);
    }
  }

  // 3. Flip household row to Zero-Knowledge E2EE mode with wrapped keys
  const { bundle } = parsed.data;
  const { error: houseErr } = await supabase
    .from("households")
    .update({
      encryption_mode: "e2ee",
      e2ee_salt: bundle.salt,
      e2ee_wrapped_key_passphrase: bundle.wrappedKeyPassphrase,
      e2ee_wrapped_key_recovery: bundle.wrappedKeyRecovery,
      e2ee_key_verifier: bundle.keyVerifier,
      e2ee_public_key_jwk: bundle.publicKeyJwk,
      e2ee_wrapped_private_key: bundle.wrappedPrivateKey,
    })
    .eq("id", householdId);

  if (houseErr) {
    console.error("[enableHouseholdE2eeAction] Household update failed:", houseErr);
    return { error: "הפעלת מצב ההצפנה מקצה לקצה על הכספת נכשלה." };
  }

  // 4. Best-effort cleanup of old plaintext attachment objects in Storage
  if (oldPathsToDelete.length > 0) {
    for (let i = 0; i < oldPathsToDelete.length; i += 100) {
      await supabase.storage
        .from(VAULT_STORAGE_BUCKET)
        .remove(oldPathsToDelete.slice(i, i + 100));
    }
  }

  revalidatePath("/");
  return { ok: true };
}

/**
 * Inserts a new client-encrypted item in Zero-Knowledge E2EE mode.
 * Zero plaintext title, merchant, cardCode, PIN, balance, or notes touch the DB.
 */
export async function createE2eeVaultItemAction(input: {
  itemType: "gift_card" | "store_credit" | "document";
  expiresAt: string | null;
  e2eePayload: string;
}): Promise<{ item?: VaultItem; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאת גישה לשמירת פריט." };
  }

  const parsed = createE2eeItemSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "הנתונים המוצפנים אינם תקינים.",
    };
  }

  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();

  const { data: inserted, error } = await supabase
    .from("vault_items")
    .insert({
      household_id: householdId,
      item_type: parsed.data.itemType,
      title: E2EE_PLACEHOLDER_TITLE,
      merchant_or_issuer: E2EE_PLACEHOLDER_MERCHANT,
      status: "active",
      expires_at: parsed.data.expiresAt,
      notes: null,
      tags: [],
      metadata: {},
      is_e2ee: true,
      e2ee_payload: parsed.data.e2eePayload,
      e2ee_sealed_key: null,
      created_by_email: auth.member.email,
      created_by_name: auth.member.displayName,
    })
    .select(
      "id, household_id, item_type, title, merchant_or_issuer, status, expires_at, notes, tags, metadata, created_by_name, created_at, is_e2ee, e2ee_payload, e2ee_sealed_key"
    )
    .single();

  if (error || !inserted) {
    console.error("[createE2eeVaultItemAction] Insert failed:", error);
    return { error: "שמירת הפריט המוצפן נכשלה. נסה שוב." };
  }

  const item = mapDbRowToVaultItem({
    ...(inserted as unknown as VaultItemDbRow),
    item_attachments: [],
  });

  return { item };
}

/**
 * Updates an existing E2EE item's ciphertext payload (used for edits, balance
 * deductions, set balance, AI sync, mark used/undo, and unsealing).
 */
export async function updateE2eeVaultItemAction(input: {
  id: string;
  itemType?: "gift_card" | "store_credit" | "document";
  status?: "active" | "used" | "expired" | "archived";
  expiresAt?: string | null;
  e2eePayload: string;
  removedAttachmentIds?: string[];
}): Promise<{ item?: VaultItem; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לערוך פריט." };
  }

  const parsed = updateE2eeItemSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "הנתונים המוצפנים אינם תקינים.",
    };
  }

  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();

  const updateFields: Record<string, unknown> = {
    title: E2EE_PLACEHOLDER_TITLE,
    merchant_or_issuer: E2EE_PLACEHOLDER_MERCHANT,
    notes: null,
    tags: [],
    metadata: {},
    is_e2ee: true,
    e2ee_payload: parsed.data.e2eePayload,
    e2ee_sealed_key: null,
  };
  if (parsed.data.itemType) updateFields.item_type = parsed.data.itemType;
  if (parsed.data.status) updateFields.status = parsed.data.status;
  if (parsed.data.expiresAt !== undefined) {
    updateFields.expires_at = parsed.data.expiresAt;
  }

  const { data: updated, error } = await supabase
    .from("vault_items")
    .update(updateFields)
    .eq("id", parsed.data.id)
    .eq("household_id", householdId)
    .select(
      `
      id,
      household_id,
      item_type,
      title,
      merchant_or_issuer,
      status,
      expires_at,
      notes,
      tags,
      metadata,
      created_by_name,
      created_at,
      is_e2ee,
      e2ee_payload,
      e2ee_sealed_key,
      item_attachments (
        id,
        item_id,
        storage_path,
        file_name,
        mime_type,
        file_size_bytes,
        is_encrypted,
        enc_iv,
        enc_sealed_key
      )
    `
    )
    .single();

  if (error || !updated) {
    console.error("[updateE2eeVaultItemAction] Update failed:", error);
    return { error: "עדכון הפריט המוצפן נכשל. נסה שוב." };
  }

  let keptAttachments = (
    (updated as unknown as VaultItemDbRow).item_attachments ?? []
  ) as AttachmentDbRow[];

  const removedIds = parsed.data.removedAttachmentIds ?? [];
  if (removedIds.length > 0) {
    const removedSet = new Set(removedIds);
    const toRemove = keptAttachments.filter((a) => removedSet.has(a.id));
    if (toRemove.length > 0) {
      const idsToDelete = toRemove.map((a) => a.id);
      const pathsToDelete = toRemove.map((a) => a.storage_path);
      const { error: delErr } = await supabase
        .from("item_attachments")
        .delete()
        .eq("item_id", parsed.data.id)
        .eq("household_id", householdId)
        .in("id", idsToDelete);
      if (!delErr) {
        keptAttachments = keptAttachments.filter((a) => !removedSet.has(a.id));
        if (pathsToDelete.length > 0) {
          await supabase.storage
            .from(VAULT_STORAGE_BUCKET)
            .remove(pathsToDelete);
        }
      }
    }
  }

  const item = mapDbRowToVaultItem({
    ...(updated as unknown as VaultItemDbRow),
    item_attachments: keptAttachments,
  });

  return { item };
}

/**
 * Silently replaces an `/api/intake` RSA-sealed item with its HVK-encrypted
 * ciphertext and clears `e2ee_sealed_key`.
 */
export async function unsealE2eeVaultItemAction(input: {
  id: string;
  e2eePayload: string;
}): Promise<{ ok?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה." };
  }
  if (!uuidSchema.safeParse(input.id).success) {
    return { error: "מזהה לא תקין." };
  }
  if (!e2eePayloadSchema.safeParse(input.e2eePayload).success) {
    return { error: "מטען מוצפן לא תקין." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("vault_items")
    .update({
      e2ee_payload: input.e2eePayload,
      e2ee_sealed_key: null,
    })
    .eq("id", input.id)
    .eq("household_id", auth.member.householdId);

  if (error) {
    console.error("[unsealE2eeVaultItemAction] Failed:", error);
    return { error: "שמירת הפענוח נכשלה." };
  }
  return { ok: true };
}
