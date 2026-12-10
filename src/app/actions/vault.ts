"use server";

import { after } from "next/server";
import { z } from "zod";
import {
  HOUSEHOLD_MISMATCH_ERROR,
  getAuthorizedFamilyMember,
  isExpectedHouseholdMatch,
  type FamilyMember,
} from "@/lib/auth";
import {
  encryptSecretString,
  encryptVaultMetadataSecrets,
  preserveUndecryptableMetadataSecrets,
  preserveUndecryptableSecretString,
} from "@/lib/crypto/envelope";
import { resolveHouseholdDek } from "@/lib/crypto/household-dek";
import { checkHouseholdStorageQuota } from "@/lib/quotas";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  SIGNED_URL_TTL_SECONDS,
  VAULT_STORAGE_BUCKET,
  mapDbRowToVaultItem,
  type AttachmentDbRow,
  type VaultItemDbRow,
} from "@/lib/vault-repository";
import {
  MAX_CATEGORY_LENGTH,
  MAX_MONETARY_AMOUNT,
  appendBalanceHistory,
  isSafeHttpUrl,
  isValidIsoDate,
  normalizeDocumentCategory,
  normalizeTags,
  type BalanceHistoryEntry,
  type VaultAttachment,
  type VaultItem,
} from "@/types/vault";

const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024; // 50 MB per file
const MAX_ENCRYPTED_ATTACHMENT_BYTES = MAX_ATTACHMENT_BYTES + 64; // AES-256-GCM 16-byte tag headroom
const MAX_FILES_PER_UPLOAD = 6;
const STANDARD_MODE_ONLY_ERROR =
  "הכספת פועלת במצב הצפנה מקצה לקצה. רענן את הדף כדי להמשיך באופן מאובטח.";
const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
]);

const uuidSchema = z.string().uuid("מזהה פריט לא תקין.");
const STORAGE_FILENAME_RE =
  /^[0-9a-zA-Z_-]+\.(jpg|jpeg|png|webp|heic|heif|pdf)$/;
const ENCRYPTED_STORAGE_FILENAME_RE = /^[0-9a-zA-Z_-]+\.enc$/;

const baseItemFieldsSchema = z.object({
  title: z.string().trim().min(1, "יש להזין כותרת").max(160),
  merchantOrIssuer: z
    .string()
    .trim()
    .min(1, "יש להזין חנות או גורם מנפיק")
    .max(120),
  expiresAt: z
    .string()
    .trim()
    .optional()
    .transform((v) => (isValidIsoDate(v) ? v : null)),
  notes: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .transform((v) => (v ? v : null)),
  amount: z.coerce
    .number()
    .min(0, "הסכום אינו תקין.")
    .max(MAX_MONETARY_AMOUNT, "הסכום גבוה מהמותר.")
    .optional()
    .default(0),
  remainingBalance: z.coerce
    .number()
    .min(0, "היתרה אינה תקינה.")
    .max(MAX_MONETARY_AMOUNT, "היתרה גבוהה מהמותר.")
    .optional(),
  currency: z.enum(["ILS", "USD", "EUR"]).optional().default("ILS"),
  cardCode: z.string().trim().max(120).optional(),
  pinCode: z.string().trim().max(40).optional(),
  redeemUrl: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => {
      if (!v) return undefined;
      const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`;
      return isSafeHttpUrl(withScheme) ? withScheme : undefined;
    }),
  branch: z.string().trim().max(120).optional(),
  receiptNumber: z.string().trim().max(80).optional(),
  documentCategory: z
    .string()
    .trim()
    .max(MAX_CATEGORY_LENGTH)
    .optional()
    .transform((v) => normalizeDocumentCategory(v)),
  ownerName: z.string().trim().max(80).optional(),
  referenceNumber: z.string().trim().max(100).optional(),
});

const createItemInputSchema = baseItemFieldsSchema
  .extend({
    itemType: z.enum(["gift_card", "store_credit", "document"]),
  })
  .superRefine((data, ctx) => {
    if (
      (data.itemType === "gift_card" || data.itemType === "store_credit") &&
      data.amount <= 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["amount"],
        message: "יש להזין סכום מקורי חיובי עבור שובר או זיכוי.",
      });
    }
  });

const updateItemInputSchema = baseItemFieldsSchema.extend({
  id: uuidSchema,
});

const addMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email("כתובת מייל לא תקינה"),
  displayName: z.string().trim().min(1, "יש להזין שם").max(60),
  role: z.enum(["admin", "member"]).default("member"),
});

function parseTagsFromFormData(formData: FormData): string[] {
  const raw = formData.get("tags");
  if (typeof raw !== "string" || !raw.trim()) return [];
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return normalizeTags(
          parsed.filter((v): v is string => typeof v === "string")
        );
      }
    } catch {
      // Fallback to comma-separated parsing below
    }
  }
  return normalizeTags(trimmed.split(","));
}

function isValidItemStoragePath(
  householdId: string,
  itemId: string,
  storagePath: string,
  isEncrypted = false
): boolean {
  const householdPrefix = `${householdId}/${itemId}/`;
  if (!storagePath.startsWith(householdPrefix)) {
    return false;
  }
  const fileName = storagePath.slice(householdPrefix.length);
  return isEncrypted
    ? ENCRYPTED_STORAGE_FILENAME_RE.test(fileName)
    : STORAGE_FILENAME_RE.test(fileName);
}

export async function createVaultItemAction(
  formData: FormData
): Promise<{ item?: VaultItem; warning?: string; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
  }
  const expectedHouseholdId =
    typeof formData.get("expectedHouseholdId") === "string"
      ? (formData.get("expectedHouseholdId") as string)
      : undefined;
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }
  if (auth.member.encryptionMode === "e2ee") {
    return { error: STANDARD_MODE_ONLY_ERROR };
  }

  const parsed = createItemInputSchema.safeParse({
    itemType: formData.get("itemType"),
    title: formData.get("title"),
    merchantOrIssuer: formData.get("merchantOrIssuer"),
    expiresAt: formData.get("expiresAt") || undefined,
    notes: formData.get("notes") || undefined,
    amount: formData.get("amount") || 0,
    currency: formData.get("currency") || "ILS",
    cardCode: formData.get("cardCode") || undefined,
    pinCode: formData.get("pinCode") || undefined,
    redeemUrl: formData.get("redeemUrl") || undefined,
    branch: formData.get("branch") || undefined,
    receiptNumber: formData.get("receiptNumber") || undefined,
    documentCategory: formData.get("documentCategory") || "כללי",
    ownerName: formData.get("ownerName") || undefined,
    referenceNumber: formData.get("referenceNumber") || undefined,
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "הפרטים שהוזנו אינם תקינים.",
    };
  }

  const input = parsed.data;
  const householdId = auth.member.householdId;
  const tags = parseTagsFromFormData(formData);
  const rawMetadata =
    input.itemType === "gift_card"
      ? {
          originalAmount: input.amount,
          remainingBalance: input.amount,
          currency: input.currency,
          ...(input.cardCode ? { cardCode: input.cardCode } : {}),
          ...(input.pinCode ? { pinCode: input.pinCode } : {}),
          ...(input.redeemUrl ? { redeemUrl: input.redeemUrl } : {}),
        }
      : input.itemType === "store_credit"
        ? {
            originalAmount: input.amount,
            remainingBalance: input.amount,
            currency: input.currency,
            ...(input.cardCode ? { cardCode: input.cardCode } : {}),
            ...(input.branch ? { branch: input.branch } : {}),
            ...(input.receiptNumber
              ? { receiptNumber: input.receiptNumber }
              : {}),
          }
        : {
            documentCategory: input.documentCategory,
            ...(input.ownerName ? { ownerName: input.ownerName } : {}),
            ...(input.referenceNumber
              ? { referenceNumber: input.referenceNumber }
              : {}),
          };

  const supabase = await createSupabaseServerClient();
  const dek = await resolveHouseholdDek({
    householdId,
    wrappedDek: auth.wrappedDek,
    supabase,
    createIfMissing: true,
  });

  const encryptedMetadata = encryptVaultMetadataSecrets(
    rawMetadata,
    dek,
    householdId
  );
  const encryptedNotes =
    encryptSecretString(input.notes, dek, householdId, "notes") ?? null;

  const { data: insertedItem, error: insertError } = await supabase
    .from("vault_items")
    .insert({
      household_id: householdId,
      item_type: input.itemType,
      title: input.title,
      merchant_or_issuer: input.merchantOrIssuer,
      status: "active",
      expires_at: input.expiresAt,
      notes: encryptedNotes,
      tags,
      metadata: encryptedMetadata,
      created_by_email: auth.member.email,
      created_by_name: auth.member.displayName,
    })
    .select(
      "id, household_id, item_type, title, merchant_or_issuer, status, expires_at, notes, tags, metadata, created_by_name, created_at, updated_at"
    )
    .single();

  if (insertError || !insertedItem) {
    console.error("[createVaultItemAction] Insert failed:", insertError);
    return { error: "שמירת הפריט נכשלה. נסה שוב." };
  }

  const item = mapDbRowToVaultItem(
    {
      ...(insertedItem as unknown as VaultItemDbRow),
      item_attachments: [],
    },
    undefined,
    { householdId, dek }
  );

  return { item };
}

export async function updateVaultItemAction(
  formData: FormData
): Promise<{ item?: VaultItem; warning?: string; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
  }
  const expectedHouseholdId =
    typeof formData.get("expectedHouseholdId") === "string"
      ? (formData.get("expectedHouseholdId") as string)
      : undefined;
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }
  if (auth.member.encryptionMode === "e2ee") {
    return { error: STANDARD_MODE_ONLY_ERROR };
  }

  const rawRemaining = formData.get("remainingBalance");
  const parsed = updateItemInputSchema.safeParse({
    id: formData.get("id"),
    title: formData.get("title"),
    merchantOrIssuer: formData.get("merchantOrIssuer"),
    expiresAt: formData.get("expiresAt") || undefined,
    notes: formData.get("notes") || undefined,
    amount: formData.get("amount") || 0,
    remainingBalance:
      rawRemaining !== null && String(rawRemaining).trim() !== ""
        ? rawRemaining
        : undefined,
    currency: formData.get("currency") || "ILS",
    cardCode: formData.get("cardCode") || undefined,
    pinCode: formData.get("pinCode") || undefined,
    redeemUrl: formData.get("redeemUrl") || undefined,
    branch: formData.get("branch") || undefined,
    receiptNumber: formData.get("receiptNumber") || undefined,
    documentCategory: formData.get("documentCategory") || "כללי",
    ownerName: formData.get("ownerName") || undefined,
    referenceNumber: formData.get("referenceNumber") || undefined,
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "הפרטים שהוזנו אינם תקינים.",
    };
  }

  let removedAttachmentIds: string[] = [];
  const rawRemoved = formData.get("removedAttachmentIds");
  if (typeof rawRemoved === "string" && rawRemoved.trim()) {
    try {
      const parsedIds = z.array(uuidSchema).safeParse(JSON.parse(rawRemoved));
      if (parsedIds.success) removedAttachmentIds = parsedIds.data;
    } catch {
      // Ignore malformed removal payload
    }
  }

  const input = parsed.data;
  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();

  const [existingRes, dek] = await Promise.all([
    supabase
      .from("vault_items")
      .select(
        "id, household_id, item_type, status, notes, metadata, updated_at, created_by_name, created_at, item_attachments(id, item_id, storage_path, file_name, mime_type, file_size_bytes)"
      )
      .eq("id", input.id)
      .eq("household_id", householdId)
      .single(),
    resolveHouseholdDek({
      householdId,
      wrappedDek: auth.wrappedDek,
      supabase,
      createIfMissing: true,
    }),
  ]);

  const { data: existing, error: fetchError } = existingRes;

  if (fetchError || !existing) {
    return { error: "הפריט לא נמצא." };
  }

  const itemType = existing.item_type as "gift_card" | "store_credit" | "document";
  const existingMeta = (existing.metadata ?? {}) as Record<string, unknown>;
  const prevBalance = Number(existingMeta.remainingBalance) || 0;
  const existingPrevBalance =
    typeof existingMeta.previousBalance === "number" &&
    existingMeta.previousBalance > 0
      ? existingMeta.previousBalance
      : undefined;
  const existingHistory = Array.isArray(existingMeta.balanceHistory)
    ? (existingMeta.balanceHistory as BalanceHistoryEntry[])
    : undefined;
  const existingLastCheck =
    typeof existingMeta.lastBalanceCheckAt === "string"
      ? existingMeta.lastBalanceCheckAt
      : undefined;

  const effectiveRemaining =
    input.remainingBalance !== undefined ? input.remainingBalance : input.amount;
  const effectiveOriginal = Math.max(input.amount, effectiveRemaining);

  const nowIso = new Date().toISOString();
  const balanceChanged =
    itemType !== "document" &&
    Math.abs(effectiveRemaining - prevBalance) > 0.001;
  const nextHistory = balanceChanged
    ? appendBalanceHistory(existingHistory, {
        id: crypto.randomUUID(),
        timestamp: nowIso,
        type: "set",
        previousBalance: prevBalance,
        newBalance: effectiveRemaining,
        delta: Number((effectiveRemaining - prevBalance).toFixed(2)),
        note: "עדכון בעריכת הפריט",
        actorName: auth.member.displayName,
      })
    : existingHistory;
  const nextLastCheck = balanceChanged ? nowIso : existingLastCheck;

  const nextStatus =
    itemType === "document"
      ? existing.status
      : effectiveRemaining === 0
        ? "used"
        : "active";

  // Preserve previousBalance when editing a used card or transitioning active -> used
  const nextPreviousBalance =
    nextStatus === "used"
      ? prevBalance > 0
        ? prevBalance
        : existingPrevBalance
      : undefined;

  const rawMetadata =
    itemType === "gift_card"
      ? {
          originalAmount: effectiveOriginal,
          remainingBalance: effectiveRemaining,
          currency: input.currency,
          ...(nextPreviousBalance !== undefined
            ? { previousBalance: nextPreviousBalance }
            : {}),
          ...(input.cardCode ? { cardCode: input.cardCode } : {}),
          ...(input.pinCode ? { pinCode: input.pinCode } : {}),
          ...(input.redeemUrl ? { redeemUrl: input.redeemUrl } : {}),
          ...(nextLastCheck ? { lastBalanceCheckAt: nextLastCheck } : {}),
          ...(nextHistory ? { balanceHistory: nextHistory } : {}),
        }
      : itemType === "store_credit"
        ? {
            originalAmount: effectiveOriginal,
            remainingBalance: effectiveRemaining,
            currency: input.currency,
            ...(nextPreviousBalance !== undefined
              ? { previousBalance: nextPreviousBalance }
              : {}),
            ...(input.cardCode ? { cardCode: input.cardCode } : {}),
            ...(input.branch ? { branch: input.branch } : {}),
            ...(input.receiptNumber
              ? { receiptNumber: input.receiptNumber }
              : {}),
            ...(nextLastCheck ? { lastBalanceCheckAt: nextLastCheck } : {}),
            ...(nextHistory ? { balanceHistory: nextHistory } : {}),
          }
        : {
            documentCategory: input.documentCategory,
            ...(input.ownerName ? { ownerName: input.ownerName } : {}),
            ...(input.referenceNumber
              ? { referenceNumber: input.referenceNumber }
              : {}),
          };

  const guardedMetadata = preserveUndecryptableMetadataSecrets(
    rawMetadata,
    existingMeta,
    dek,
    householdId
  );
  const guardedNotes = preserveUndecryptableSecretString(
    input.notes,
    existing.notes,
    dek,
    householdId,
    "notes"
  );
  const encryptedMetadata = encryptVaultMetadataSecrets(
    guardedMetadata,
    dek,
    householdId
  );
  const encryptedNotes =
    encryptSecretString(guardedNotes, dek, householdId, "notes") ?? null;

  const tags = parseTagsFromFormData(formData);
  const expectedUpdatedAt =
    typeof formData.get("expectedUpdatedAt") === "string"
      ? (formData.get("expectedUpdatedAt") as string).trim()
      : "";
  if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
    return { error: "הפריט עודכן במקביל ממכשיר אחר. רענן ונסה שוב." };
  }

  const existingAttachments = (existing.item_attachments ?? []) as AttachmentDbRow[];
  const removedSet = new Set(removedAttachmentIds);
  const toRemove = existingAttachments.filter((att) => removedSet.has(att.id));
  const idsToDelete = toRemove.map((a) => a.id);
  const pathsToDelete = toRemove.map((a) => a.storage_path);

  // Update vault_items FIRST with optimistic lock; only remove attachments after commit
  const updateResult = await supabase
    .from("vault_items")
    .update({
      title: input.title,
      merchant_or_issuer: input.merchantOrIssuer,
      status: nextStatus,
      expires_at: input.expiresAt,
      notes: encryptedNotes,
      tags,
      metadata: encryptedMetadata,
    })
    .eq("id", input.id)
    .eq("household_id", householdId)
    .eq("updated_at", existing.updated_at)
    .select(
      "id, household_id, item_type, title, merchant_or_issuer, status, expires_at, notes, tags, metadata, created_by_name, created_at, updated_at"
    );

  if (updateResult.error) {
    console.error("[updateVaultItemAction] Update failed:", updateResult.error);
    return { error: "עדכון הפריט נכשל. נסה שוב." };
  }

  const updatedRow = updateResult.data?.[0];
  if (!updatedRow) {
    return { error: "הפריט עודכן במקביל ממכשיר אחר. רענן ונסה שוב." };
  }

  let keptAttachments = existingAttachments;
  if (idsToDelete.length > 0) {
    const delAttResult = await supabase
      .from("item_attachments")
      .delete()
      .in("id", idsToDelete)
      .eq("item_id", input.id)
      .eq("household_id", householdId);

    if (!delAttResult.error) {
      keptAttachments = existingAttachments.filter(
        (att) => !removedSet.has(att.id)
      );
      if (pathsToDelete.length > 0) {
        after(async () => {
          try {
            await supabase.storage
              .from(VAULT_STORAGE_BUCKET)
              .remove(pathsToDelete);
          } catch (storageErr) {
            console.error(
              "[updateVaultItemAction] Deferred storage cleanup failed:",
              storageErr
            );
          }
        });
      }
    }
  }

  const item = mapDbRowToVaultItem(
    {
      ...(updatedRow as unknown as VaultItemDbRow),
      item_attachments: keptAttachments,
    },
    undefined,
    { householdId, dek }
  );

  return { item };
}

const uploadedDescriptorSchema = z
  .object({
    storagePath: z.string().trim().min(3).max(400),
    fileName: z.string().trim().min(1).max(255),
    mimeType: z
      .string()
      .trim()
      .refine((m) => ALLOWED_ATTACHMENT_MIME_TYPES.has(m), "פורמט קובץ לא נתמך."),
    fileSizeBytes: z.number().int().min(1).max(MAX_ENCRYPTED_ATTACHMENT_BYTES),
    isEncrypted: z.boolean().optional(),
    encIv: z.string().trim().min(8).max(64).optional(),
  })
  .superRefine((desc, ctx) => {
    if (desc.isEncrypted) {
      if (!desc.encIv) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["encIv"],
          message: "חסר וקטור הצפנה לקובץ המוצפן.",
        });
      }
    } else if (desc.fileSizeBytes > MAX_ATTACHMENT_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fileSizeBytes"],
        message: "גודל הקובץ חורג מ-50MB.",
      });
    }
  });

/**
 * Registers metadata rows in `item_attachments` for files already uploaded
 * directly from the browser to the household-scoped private Supabase Storage
 * folder and returns fresh Signed URLs concurrently in a single round-trip.
 */
export async function registerAttachmentsAction(
  itemId: string,
  descriptors: Array<{
    storagePath: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    isEncrypted?: boolean;
    encIv?: string;
  }>,
  expectedHouseholdId?: string
): Promise<{
  attachments?: VaultAttachment[];
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לצרף קבצים." };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  if (!uuidSchema.safeParse(itemId).success) {
    return { error: "מזהה פריט לא תקין." };
  }

  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();

  const cleanupPaths = async (rawPaths: string[]) => {
    const safePaths = rawPaths.filter(
      (p) =>
        typeof p === "string" &&
        p.startsWith(`${householdId}/`) &&
        !p.includes("..")
    );
    if (safePaths.length > 0) {
      await supabase.storage.from(VAULT_STORAGE_BUCKET).remove(safePaths);
    }
  };

  const parsed = z
    .array(uploadedDescriptorSchema)
    .min(1)
    .max(MAX_FILES_PER_UPLOAD)
    .safeParse(descriptors);

  if (!parsed.success) {
    await cleanupPaths(descriptors.map((d) => d.storagePath));
    return { error: "פרטי הקבצים שהועלו אינם תקינים." };
  }

  const isE2eeHousehold = auth.member.encryptionMode === "e2ee";
  const paths = parsed.data.map((desc) => desc.storagePath);

  for (const desc of parsed.data) {
    const wantsEncrypted = Boolean(desc.isEncrypted);
    if (isE2eeHousehold && !wantsEncrypted) {
      await cleanupPaths(paths);
      return {
        error: "בכספת מוצפנת מקצה לקצה ניתן להעלות קבצים מוצפנים בלבד.",
      };
    }
    if (
      !isValidItemStoragePath(
        householdId,
        itemId,
        desc.storagePath,
        wantsEncrypted
      )
    ) {
      await cleanupPaths(paths);
      return { error: "נתיב קובץ לא תקין." };
    }
  }

  // Verify the target item belongs to this household before attaching files
  const { data: targetItem, error: itemCheckErr } = await supabase
    .from("vault_items")
    .select("id")
    .eq("id", itemId)
    .eq("household_id", householdId)
    .maybeSingle();

  if (itemCheckErr || !targetItem) {
    await cleanupPaths(paths);
    return { error: "הפריט לא נמצא בכספת הפעילה." };
  }

  // Prefer server-verified byte sizes from `storage.objects` (Migration 007)
  // so clients cannot spoof `fileSizeBytes: 1` to bypass the 250 MB quota.
  const verifiedSizeByPath = new Map<string, number>();
  try {
    const sizeRpc = await supabase.rpc("get_storage_object_sizes", {
      p_household_id: householdId,
      p_paths: paths,
    });
    if (!sizeRpc.error && Array.isArray(sizeRpc.data)) {
      for (const row of sizeRpc.data as Array<{
        object_name?: string;
        size_bytes?: number | string;
      }>) {
        if (row.object_name) {
          const sz = Number(row.size_bytes);
          if (Number.isFinite(sz) && sz > 0) {
            verifiedSizeByPath.set(row.object_name, sz);
          }
        }
      }
    }
  } catch {
    // Graceful pre-007 fallback to descriptor sizes
  }

  const resolvedDescriptors = parsed.data.map((desc) => {
    const serverSize = verifiedSizeByPath.get(desc.storagePath);
    const effectiveSize =
      serverSize && serverSize > 0 ? serverSize : desc.fileSizeBytes;
    return { ...desc, effectiveSize };
  });

  for (const desc of resolvedDescriptors) {
    const maxAllowed = desc.isEncrypted
      ? MAX_ENCRYPTED_ATTACHMENT_BYTES
      : MAX_ATTACHMENT_BYTES;
    if (desc.effectiveSize > maxAllowed) {
      await cleanupPaths(paths);
      return { error: "גודל הקובץ חורג מהמגבלה המותרת (50MB)." };
    }
  }

  // Because the blobs are already uploaded into `storage.objects`, check quota
  // accounting for any delta not yet reflected in `item_attachments`.
  const totalIncomingBytes = resolvedDescriptors.reduce(
    (sum, desc) => sum + desc.effectiveSize,
    0
  );

  const storageQuota = await checkHouseholdStorageQuota(
    householdId,
    // When Migration 007 sums storage.objects directly, the uploaded files are
    // already included in `usedBytes`; passing 0 checks `usedBytes > quotaBytes`
    // while pre-007 fallback only sums `item_attachments`, so check accurately:
    verifiedSizeByPath.size === paths.length ? 0 : totalIncomingBytes,
    supabase
  );
  if (!storageQuota.allowed) {
    await cleanupPaths(paths);
    return {
      error:
        storageQuota.errorHebrew ??
        "חריגה מנפח האחסון המרבי של הכספת. מחק קבצים ישנים ונסה שוב.",
    };
  }

  // Insert DB rows and mint fresh Signed URLs concurrently (saves 1 full RTT)
  const [insertRes, signedRes] = await Promise.all([
    supabase
      .from("item_attachments")
      .insert(
        resolvedDescriptors.map((desc) => ({
          household_id: householdId,
          item_id: itemId,
          storage_path: desc.storagePath,
          file_name: desc.fileName,
          mime_type: desc.mimeType,
          file_size_bytes: desc.effectiveSize,
          is_encrypted: Boolean(desc.isEncrypted),
          enc_iv: desc.isEncrypted ? (desc.encIv ?? null) : null,
        }))
      )
      .select(
        "id, item_id, storage_path, file_name, mime_type, file_size_bytes, is_encrypted, enc_iv, enc_sealed_key"
      ),
    supabase.storage
      .from(VAULT_STORAGE_BUCKET)
      .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS),
  ]);

  if (insertRes.error || !insertRes.data || insertRes.data.length === 0) {
    console.error("[registerAttachmentsAction] DB insert failed:", insertRes.error);
    await cleanupPaths(paths);
    return { error: "שמירת פרטי הקבצים נכשלה. נסה שוב." };
  }

  const signedByPath = new Map<string, string>();
  for (const entry of signedRes.data ?? []) {
    if (entry.path && entry.signedUrl) {
      signedByPath.set(entry.path, entry.signedUrl);
    }
  }

  const mapped: VaultAttachment[] = (insertRes.data as AttachmentDbRow[]).map(
    (att) => ({
      id: att.id,
      fileName: att.file_name,
      mimeType: att.mime_type,
      fileSizeBytes: Number(att.file_size_bytes) || 0,
      storagePath: att.storage_path,
      previewUrl: signedByPath.get(att.storage_path),
      ...(att.is_encrypted ? { isEncrypted: true } : {}),
      ...(att.enc_iv ? { encIv: att.enc_iv } : {}),
      ...(att.enc_sealed_key ? { encSealedKey: att.enc_sealed_key } : {}),
    })
  );

  return { attachments: mapped };
}

export async function deleteAttachmentAction(
  itemId: string,
  attachmentId: string,
  expectedHouseholdId?: string
): Promise<{ ok?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה להסיר קובץ." };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  if (
    !uuidSchema.safeParse(itemId).success ||
    !uuidSchema.safeParse(attachmentId).success
  ) {
    return { error: "מזהה קובץ לא תקין." };
  }

  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();
  const { data: row } = await supabase
    .from("item_attachments")
    .select("id, storage_path")
    .eq("id", attachmentId)
    .eq("item_id", itemId)
    .eq("household_id", householdId)
    .maybeSingle();

  if (!row) {
    return { error: "הקובץ לא נמצא." };
  }

  const { error: delError } = await supabase
    .from("item_attachments")
    .delete()
    .eq("id", attachmentId)
    .eq("item_id", itemId)
    .eq("household_id", householdId);

  if (delError) {
    console.error("[deleteAttachmentAction] Delete failed:", delError);
    return { error: "הסרת הקובץ נכשלה." };
  }

  if (row.storage_path) {
    const storagePath = row.storage_path;
    after(async () => {
      try {
        await supabase.storage.from(VAULT_STORAGE_BUCKET).remove([storagePath]);
      } catch (storageErr) {
        console.error(
          "[deleteAttachmentAction] Deferred storage cleanup failed:",
          storageErr
        );
      }
    });
  }

  return { ok: true };
}

/**
 * Generates fresh 30-minute Signed URLs on demand for an item's private files.
 * Keeps initial page load fast and ensures images/PDFs never break in a
 * suspended iOS standalone PWA after 30 minutes.
 */
export async function getItemSignedUrlsAction(
  itemId: string
): Promise<{ urlsById?: Record<string, string>; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לצפות בקבצים." };
  }

  if (!uuidSchema.safeParse(itemId).success) {
    return { error: "מזהה פריט לא תקין." };
  }

  const supabase = await createSupabaseServerClient();
  const { data: rows, error } = await supabase
    .from("item_attachments")
    .select("id, storage_path")
    .eq("item_id", itemId)
    .eq("household_id", auth.member.householdId);

  if (error || !rows || rows.length === 0) {
    return { urlsById: {} };
  }

  const paths = rows.map((r) => r.storage_path);
  const { data: signedData, error: signError } = await supabase.storage
    .from(VAULT_STORAGE_BUCKET)
    .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS);

  if (signError || !signedData) {
    console.error("[getItemSignedUrlsAction] Sign failed:", signError);
    return { error: "לא הצלחנו לטעון תצוגה מקדימה של הקובץ." };
  }

  const pathToUrl = new Map<string, string>();
  for (const entry of signedData) {
    if (entry.path && entry.signedUrl) {
      pathToUrl.set(entry.path, entry.signedUrl);
    }
  }

  const urlsById: Record<string, string> = {};
  for (const row of rows) {
    const url = pathToUrl.get(row.storage_path);
    if (url) urlsById[row.id] = url;
  }

  return { urlsById };
}

export async function deductBalanceAction(
  itemId: string,
  amountSpent: number,
  note?: string,
  expectedHouseholdId?: string,
  expectedUpdatedAt?: string
): Promise<{
  remainingBalance?: number;
  status?: "active" | "used";
  balanceHistory?: BalanceHistoryEntry[];
  lastBalanceCheckAt?: string;
  updatedAt?: string;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }
  if (auth.member.encryptionMode === "e2ee") {
    return { error: STANDARD_MODE_ONLY_ERROR };
  }

  if (!uuidSchema.safeParse(itemId).success) {
    return { error: "מזהה פריט לא תקין." };
  }

  if (
    !Number.isFinite(amountSpent) ||
    amountSpent <= 0 ||
    amountSpent > MAX_MONETARY_AMOUNT
  ) {
    return { error: "יש להזין סכום חיובי תקין." };
  }

  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();
  const { data: existing, error: fetchError } = await supabase
    .from("vault_items")
    .select("id, item_type, status, metadata, updated_at")
    .eq("id", itemId)
    .eq("household_id", householdId)
    .single();

  if (fetchError || !existing) {
    return { error: "הפריט לא נמצא." };
  }

  if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
    return { error: "הפריט עודכן במקביל ממכשיר אחר. רענן ונסה שוב." };
  }

  if (existing.item_type === "document") {
    return { error: "לא ניתן לעדכן יתרה עבור מסמך." };
  }

  const meta = (existing.metadata ?? {}) as Record<string, unknown>;
  const currentBalance = Number(meta.remainingBalance) || 0;
  if (amountSpent > currentBalance + 0.001) {
    return { error: "הסכום שהוזן גבוה מהיתרה הזמינה בכרטיס." };
  }

  const nextBalance = Math.max(
    0,
    Number((currentBalance - amountSpent).toFixed(2))
  );
  const nextStatus: "active" | "used" = nextBalance === 0 ? "used" : "active";
  const nowIso = new Date().toISOString();
  const existingHistory = Array.isArray(meta.balanceHistory)
    ? (meta.balanceHistory as BalanceHistoryEntry[])
    : undefined;
  const cleanNote = note?.trim().slice(0, 120) || undefined;
  const nextHistory = appendBalanceHistory(existingHistory, {
    id: crypto.randomUUID(),
    timestamp: nowIso,
    type: "deduct",
    previousBalance: currentBalance,
    newBalance: nextBalance,
    delta: Number((nextBalance - currentBalance).toFixed(2)),
    note: cleanNote,
    actorName: auth.member.displayName,
  });

  const { data: updatedRows, error: updateError } = await supabase
    .from("vault_items")
    .update({
      status: nextStatus,
      metadata: {
        ...meta,
        remainingBalance: nextBalance,
        lastBalanceCheckAt: nowIso,
        balanceHistory: nextHistory,
        ...(nextStatus === "used" ? { previousBalance: currentBalance } : {}),
      },
    })
    .eq("id", itemId)
    .eq("household_id", householdId)
    .eq("updated_at", existing.updated_at)
    .select("id, updated_at");

  if (updateError) {
    console.error("[deductBalanceAction] Update failed:", updateError);
    return { error: "עדכון היתרה נכשל." };
  }

  if (!updatedRows || updatedRows.length === 0) {
    return { error: "הפריט עודכן במקביל ממכשיר אחר. רענן ונסה שוב." };
  }

  return {
    remainingBalance: nextBalance,
    status: nextStatus,
    balanceHistory: nextHistory,
    lastBalanceCheckAt: nowIso,
    updatedAt: (updatedRows[0] as { updated_at?: string })?.updated_at,
  };
}

export async function setBalanceAction(
  itemId: string,
  newBalance: number,
  options?: {
    note?: string;
    source?: "set" | "ai_sync";
    expectedHouseholdId?: string;
    expectedUpdatedAt?: string;
  }
): Promise<{
  remainingBalance?: number;
  originalAmount?: number;
  status?: "active" | "used";
  balanceHistory?: BalanceHistoryEntry[];
  lastBalanceCheckAt?: string;
  updatedAt?: string;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
  }
  if (
    !isExpectedHouseholdMatch(
      auth.member.householdId,
      options?.expectedHouseholdId
    )
  ) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }
  if (auth.member.encryptionMode === "e2ee") {
    return { error: STANDARD_MODE_ONLY_ERROR };
  }

  if (!uuidSchema.safeParse(itemId).success) {
    return { error: "מזהה פריט לא תקין." };
  }

  if (
    !Number.isFinite(newBalance) ||
    newBalance < 0 ||
    newBalance > MAX_MONETARY_AMOUNT
  ) {
    return { error: "יש להזין יתרה תקינה (0 ומעלה)." };
  }

  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();
  const { data: existing, error: fetchError } = await supabase
    .from("vault_items")
    .select("id, item_type, status, metadata, updated_at")
    .eq("id", itemId)
    .eq("household_id", householdId)
    .single();

  if (fetchError || !existing) {
    return { error: "הפריט לא נמצא." };
  }

  if (
    options?.expectedUpdatedAt &&
    existing.updated_at !== options.expectedUpdatedAt
  ) {
    return { error: "הפריט עודכן במקביל ממכשיר אחר. רענן ונסה שוב." };
  }

  if (existing.item_type === "document") {
    return { error: "לא ניתן לעדכן יתרה עבור מסמך." };
  }

  const meta = (existing.metadata ?? {}) as Record<string, unknown>;
  const currentBalance = Number(meta.remainingBalance) || 0;
  const currentOriginal = Number(meta.originalAmount) || 0;
  const safeBalance = Number(Math.max(0, newBalance).toFixed(2));
  const nextOriginal = Number(
    Math.max(currentOriginal, safeBalance).toFixed(2)
  );
  const nextStatus: "active" | "used" = safeBalance === 0 ? "used" : "active";
  const nowIso = new Date().toISOString();

  const existingHistory = Array.isArray(meta.balanceHistory)
    ? (meta.balanceHistory as BalanceHistoryEntry[])
    : undefined;
  const cleanNote = options?.note?.trim().slice(0, 120) || undefined;
  const nextHistory = appendBalanceHistory(existingHistory, {
    id: crypto.randomUUID(),
    timestamp: nowIso,
    type: options?.source === "ai_sync" ? "ai_sync" : "set",
    previousBalance: currentBalance,
    newBalance: safeBalance,
    delta: Number((safeBalance - currentBalance).toFixed(2)),
    note: cleanNote,
    actorName: auth.member.displayName,
  });

  const nextMeta: Record<string, unknown> = {
    ...meta,
    originalAmount: nextOriginal,
    remainingBalance: safeBalance,
    lastBalanceCheckAt: nowIso,
    balanceHistory: nextHistory,
  };
  if (nextStatus === "used" && currentBalance > 0) {
    nextMeta.previousBalance = currentBalance;
  } else if (nextStatus === "active") {
    delete nextMeta.previousBalance;
  }

  const { data: updatedRows, error: updateError } = await supabase
    .from("vault_items")
    .update({
      status: nextStatus,
      metadata: nextMeta,
    })
    .eq("id", itemId)
    .eq("household_id", householdId)
    .eq("updated_at", existing.updated_at)
    .select("id, updated_at");

  if (updateError) {
    console.error("[setBalanceAction] Update failed:", updateError);
    return { error: "עדכון היתרה נכשל." };
  }

  if (!updatedRows || updatedRows.length === 0) {
    return { error: "הפריט עודכן במקביל ממכשיר אחר. רענן ונסה שוב." };
  }

  return {
    remainingBalance: safeBalance,
    originalAmount: nextOriginal,
    status: nextStatus,
    balanceHistory: nextHistory,
    lastBalanceCheckAt: nowIso,
    updatedAt: (updatedRows[0] as { updated_at?: string })?.updated_at,
  };
}

export async function toggleUsedAction(
  itemId: string,
  expectedHouseholdId?: string,
  options?: {
    expectedUpdatedAt?: string;
    targetStatus?: "active" | "used";
  }
): Promise<{
  remainingBalance?: number;
  previousBalance?: number;
  status?: "active" | "used";
  balanceHistory?: BalanceHistoryEntry[];
  lastBalanceCheckAt?: string;
  updatedAt?: string;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }
  if (auth.member.encryptionMode === "e2ee") {
    return { error: STANDARD_MODE_ONLY_ERROR };
  }

  if (!uuidSchema.safeParse(itemId).success) {
    return { error: "מזהה פריט לא תקין." };
  }

  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();
  const { data: existing, error: fetchError } = await supabase
    .from("vault_items")
    .select("id, item_type, status, metadata, updated_at")
    .eq("id", itemId)
    .eq("household_id", householdId)
    .single();

  if (fetchError || !existing) {
    return { error: "הפריט לא נמצא." };
  }

  if (
    options?.expectedUpdatedAt &&
    existing.updated_at !== options.expectedUpdatedAt
  ) {
    return { error: "הפריט עודכן במקביל ממכשיר אחר. רענן ונסה שוב." };
  }

  if (existing.item_type === "document") {
    return { error: "פעולה זו זמינה לשוברים וזיכויים בלבד." };
  }

  const meta = (existing.metadata ?? {}) as Record<string, unknown>;
  const nextUsed = options?.targetStatus
    ? options.targetStatus === "used"
    : existing.status !== "used";
  const currentBalance = Number(meta.remainingBalance) || 0;
  const originalAmount = Number(meta.originalAmount) || 0;
  const savedPrevious =
    typeof meta.previousBalance === "number" && meta.previousBalance > 0
      ? meta.previousBalance
      : originalAmount;

  const nextBalance = nextUsed
    ? 0
    : currentBalance > 0
      ? currentBalance
      : savedPrevious;
  const nextStatus: "active" | "used" = nextUsed ? "used" : "active";
  const nextPreviousBalance = nextUsed
    ? currentBalance > 0
      ? currentBalance
      : savedPrevious
    : undefined;

  const nowIso = new Date().toISOString();
  const existingHistory = Array.isArray(meta.balanceHistory)
    ? (meta.balanceHistory as BalanceHistoryEntry[])
    : undefined;
  const nextHistory = appendBalanceHistory(existingHistory, {
    id: crypto.randomUUID(),
    timestamp: nowIso,
    type: nextUsed ? "mark_used" : "reactivate",
    previousBalance: currentBalance,
    newBalance: nextBalance,
    delta: Number((nextBalance - currentBalance).toFixed(2)),
    actorName: auth.member.displayName,
  });

  const nextMeta: Record<string, unknown> = {
    ...meta,
    remainingBalance: nextBalance,
    lastBalanceCheckAt: nowIso,
    balanceHistory: nextHistory,
  };
  if (nextPreviousBalance !== undefined) {
    nextMeta.previousBalance = nextPreviousBalance;
  } else {
    delete nextMeta.previousBalance;
  }

  const { data: updatedRows, error: updateError } = await supabase
    .from("vault_items")
    .update({
      status: nextStatus,
      metadata: nextMeta,
    })
    .eq("id", itemId)
    .eq("household_id", householdId)
    .eq("updated_at", existing.updated_at)
    .select("id, updated_at");

  if (updateError) {
    console.error("[toggleUsedAction] Update failed:", updateError);
    return { error: "עדכון הסטטוס נכשל." };
  }

  if (!updatedRows || updatedRows.length === 0) {
    return { error: "הפריט עודכן במקביל ממכשיר אחר. רענן ונסה שוב." };
  }

  return {
    remainingBalance: nextBalance,
    previousBalance: nextPreviousBalance,
    status: nextStatus,
    balanceHistory: nextHistory,
    lastBalanceCheckAt: nowIso,
    updatedAt: (updatedRows[0] as { updated_at?: string })?.updated_at,
  };
}

export async function deleteVaultItemAction(
  itemId: string,
  expectedHouseholdId?: string
): Promise<{ ok?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  if (!uuidSchema.safeParse(itemId).success) {
    return { error: "מזהה פריט לא תקין." };
  }

  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();

  const { data: attachments } = await supabase
    .from("item_attachments")
    .select("storage_path")
    .eq("item_id", itemId)
    .eq("household_id", householdId);

  const paths = (attachments ?? [])
    .map((a) => a.storage_path)
    .filter((p): p is string => Boolean(p));

  const { data: deletedRows, error: deleteError } = await supabase
    .from("vault_items")
    .delete()
    .eq("id", itemId)
    .eq("household_id", householdId)
    .select("id");

  if (deleteError) {
    console.error("[deleteVaultItemAction] Delete failed:", deleteError);
    return { error: "מחיקת הפריט נכשלה." };
  }

  if (!deletedRows || deletedRows.length === 0) {
    return { error: "הפריט לא נמצא בכספת הפעילה או שכבר נמחק." };
  }

  if (paths.length > 0) {
    after(async () => {
      try {
        const { error: storageError } = await supabase.storage
          .from(VAULT_STORAGE_BUCKET)
          .remove(paths);
        if (storageError) {
          console.error(
            "[deleteVaultItemAction] Storage cleanup warning:",
            storageError
          );
        }
      } catch (err) {
        console.error("[deleteVaultItemAction] Deferred cleanup error:", err);
      }
    });
  }

  return { ok: true };
}

export async function addFamilyMemberAction(input: {
  email: string;
  displayName: string;
  role: "admin" | "member";
  expectedHouseholdId?: string;
}): Promise<{ member?: FamilyMember; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized" || auth.member.role !== "admin") {
    return { error: "רק מנהל משפחה יכול להוסיף חברים." };
  }
  if (
    !isExpectedHouseholdMatch(
      auth.member.householdId,
      input.expectedHouseholdId
    )
  ) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  const parsed = addMemberSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "הפרטים שהוזנו אינם תקינים.",
    };
  }

  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("family_members")
    .insert({
      household_id: householdId,
      email: parsed.data.email,
      display_name: parsed.data.displayName,
      role: parsed.data.role,
    })
    .select("id, household_id, email, display_name, role, created_at")
    .single();

  if (error || !data) {
    if (error?.code === "23505") {
      return { error: "כתובת המייל הזו כבר קיימת במשפחה." };
    }
    console.error("[addFamilyMemberAction] Insert failed:", error);
    return { error: "לא ניתן להוסיף חבר משפחה כרגע." };
  }

  return {
    member: {
      id: data.id,
      householdId: data.household_id,
      householdName: auth.member.householdName,
      encryptionMode: auth.member.encryptionMode,
      email: data.email,
      displayName: data.display_name,
      role: data.role === "admin" ? "admin" : "member",
      createdAt: data.created_at,
    },
  };
}

export async function removeFamilyMemberAction(
  memberId: string,
  expectedHouseholdId?: string
): Promise<{ ok?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized" || auth.member.role !== "admin") {
    return { error: "רק מנהל משפחה יכול להסיר חברים." };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  if (!uuidSchema.safeParse(memberId).success) {
    return { error: "מזהה משתמש לא תקין." };
  }

  if (memberId === auth.member.id) {
    return { error: "לא ניתן להסיר את החשבון שלך עצמך." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("family_members")
    .delete()
    .eq("id", memberId)
    .eq("household_id", auth.member.householdId);

  if (error) {
    console.error("[removeFamilyMemberAction] Delete failed:", error);
    return { error: "הסרת חבר המשפחה נכשלה." };
  }

  return { ok: true };
}
