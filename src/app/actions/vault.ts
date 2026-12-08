"use server";

import { z } from "zod";
import { getAuthorizedFamilyMember, type FamilyMember } from "@/lib/auth";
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
  appendBalanceHistory,
  isSafeHttpUrl,
  normalizeDocumentCategory,
  normalizeTags,
  type BalanceHistoryEntry,
  type VaultAttachment,
  type VaultItem,
} from "@/types/vault";

const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024; // 50 MB per file
const MAX_FILES_PER_UPLOAD = 6;
const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
]);

const uuidSchema = z.string().uuid("מזהה פריט לא תקין.");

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
    .transform((v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)),
  notes: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .transform((v) => (v ? v : null)),
  amount: z.coerce.number().nonnegative().optional().default(0),
  remainingBalance: z.coerce.number().nonnegative().optional(),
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

const createItemInputSchema = baseItemFieldsSchema.extend({
  itemType: z.enum(["gift_card", "store_credit", "document"]),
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

function sanitizeFileExt(fileName: string, mimeType: string): string {
  const ext = fileName
    .split(".")
    .pop()
    ?.toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (ext && ext.length <= 5) return ext;
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/webp") return "webp";
  if (mimeType === "application/pdf") return "pdf";
  return "jpg";
}

function extractUploadedFiles(formData: FormData): File[] {
  const multi = formData.getAll("attachments");
  const single = formData.get("attachment");
  const raw = multi.length > 0 ? multi : single ? [single] : [];
  return raw.filter((entry): entry is File => entry instanceof File && entry.size > 0);
}

function validateUploadedFiles(files: File[]): string | null {
  if (files.length > MAX_FILES_PER_UPLOAD) {
    return `ניתן לצרף עד ${MAX_FILES_PER_UPLOAD} קבצים בפעולה אחת.`;
  }
  for (const file of files) {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      return `הקובץ "${file.name}" גדול מ-50MB.`;
    }
    const mimeType = file.type || "image/jpeg";
    if (!ALLOWED_ATTACHMENT_MIME_TYPES.has(mimeType)) {
      return `פורמט הקובץ "${file.name}" לא נתמך. ניתן לצרף JPG, PNG, WebP, HEIC או PDF.`;
    }
  }
  return null;
}

async function uploadFilesForItem(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  itemId: string,
  files: File[]
): Promise<{
  attachments: AttachmentDbRow[];
  signedUrlByPath: Map<string, string>;
  failedCount: number;
}> {
  const attachments: AttachmentDbRow[] = [];
  const signedUrlByPath = new Map<string, string>();
  let failedCount = 0;

  await Promise.all(
    files.map(async (file) => {
      const mimeType = file.type || "image/jpeg";
      const ext = sanitizeFileExt(file.name, mimeType);
      const storagePath = `${itemId}/${crypto.randomUUID()}.${ext}`;
      const fileBuffer = Buffer.from(await file.arrayBuffer());

      const { error: uploadError } = await supabase.storage
        .from(VAULT_STORAGE_BUCKET)
        .upload(storagePath, fileBuffer, {
          contentType: mimeType,
          upsert: false,
        });

      if (uploadError) {
        console.error("[uploadFilesForItem] Storage upload failed:", uploadError);
        failedCount += 1;
        return;
      }

      const [attResult, signedResult] = await Promise.all([
        supabase
          .from("item_attachments")
          .insert({
            item_id: itemId,
            storage_path: storagePath,
            file_name: file.name || `attachment.${ext}`,
            mime_type: mimeType,
            file_size_bytes: file.size,
          })
          .select(
            "id, item_id, storage_path, file_name, mime_type, file_size_bytes"
          )
          .single(),
        supabase.storage
          .from(VAULT_STORAGE_BUCKET)
          .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS),
      ]);

      if (attResult.data) {
        attachments.push(attResult.data as AttachmentDbRow);
      } else {
        failedCount += 1;
      }
      if (signedResult.data?.signedUrl) {
        signedUrlByPath.set(storagePath, signedResult.data.signedUrl);
      }
    })
  );

  return { attachments, signedUrlByPath, failedCount };
}

export async function createVaultItemAction(
  formData: FormData
): Promise<{ item?: VaultItem; warning?: string; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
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

  const files = extractUploadedFiles(formData);
  const fileError = validateUploadedFiles(files);
  if (fileError) {
    return { error: fileError };
  }

  const input = parsed.data;
  const tags = parseTagsFromFormData(formData);
  const metadata =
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

  const { data: insertedItem, error: insertError } = await supabase
    .from("vault_items")
    .insert({
      item_type: input.itemType,
      title: input.title,
      merchant_or_issuer: input.merchantOrIssuer,
      status: "active",
      expires_at: input.expiresAt,
      notes: input.notes,
      tags,
      metadata,
      created_by_email: auth.member.email,
      created_by_name: auth.member.displayName,
    })
    .select(
      "id, item_type, title, merchant_or_issuer, status, expires_at, notes, tags, metadata, created_by_name, created_at"
    )
    .single();

  if (insertError || !insertedItem) {
    console.error("[createVaultItemAction] Insert failed:", insertError);
    return { error: "שמירת הפריט נכשלה. נסה שוב." };
  }

  let attachments: AttachmentDbRow[] = [];
  let signedUrlByPath = new Map<string, string>();
  let warning: string | undefined;

  if (files.length > 0) {
    const uploaded = await uploadFilesForItem(supabase, insertedItem.id, files);
    attachments = uploaded.attachments;
    signedUrlByPath = uploaded.signedUrlByPath;
    if (uploaded.failedCount > 0) {
      warning =
        uploaded.failedCount === files.length
          ? "הפריט נשמר, אך העלאת הקבצים המצורפים נכשלה."
          : `הפריט נשמר, אך ${uploaded.failedCount} קבצים לא הועלו.`;
    }
  }

  const item = mapDbRowToVaultItem(
    {
      ...(insertedItem as unknown as VaultItemDbRow),
      item_attachments: attachments,
    },
    signedUrlByPath
  );

  return { item, warning };
}

export async function updateVaultItemAction(
  formData: FormData
): Promise<{ item?: VaultItem; warning?: string; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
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

  const newFiles = extractUploadedFiles(formData);
  const fileError = validateUploadedFiles(newFiles);
  if (fileError) {
    return { error: fileError };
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
  const supabase = await createSupabaseServerClient();

  const { data: existing, error: fetchError } = await supabase
    .from("vault_items")
    .select(
      "id, item_type, status, metadata, created_by_name, created_at, item_attachments(id, item_id, storage_path, file_name, mime_type, file_size_bytes)"
    )
    .eq("id", input.id)
    .single();

  if (fetchError || !existing) {
    return { error: "הפריט לא נמצא." };
  }

  const itemType = existing.item_type as "gift_card" | "store_credit" | "document";
  const existingMeta = (existing.metadata ?? {}) as Record<string, unknown>;
  const prevBalance = Number(existingMeta.remainingBalance) || 0;
  const existingHistory = Array.isArray(existingMeta.balanceHistory)
    ? (existingMeta.balanceHistory as BalanceHistoryEntry[])
    : undefined;
  const existingLastCheck =
    typeof existingMeta.lastBalanceCheckAt === "string"
      ? existingMeta.lastBalanceCheckAt
      : undefined;
  const existingCheckUrl =
    typeof existingMeta.balanceCheckUrl === "string"
      ? existingMeta.balanceCheckUrl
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

  const metadata =
    itemType === "gift_card"
      ? {
          originalAmount: effectiveOriginal,
          remainingBalance: effectiveRemaining,
          currency: input.currency,
          ...(input.cardCode ? { cardCode: input.cardCode } : {}),
          ...(input.pinCode ? { pinCode: input.pinCode } : {}),
          ...(input.redeemUrl ? { redeemUrl: input.redeemUrl } : {}),
          ...(existingCheckUrl ? { balanceCheckUrl: existingCheckUrl } : {}),
          ...(nextLastCheck ? { lastBalanceCheckAt: nextLastCheck } : {}),
          ...(nextHistory ? { balanceHistory: nextHistory } : {}),
        }
      : itemType === "store_credit"
        ? {
            originalAmount: effectiveOriginal,
            remainingBalance: effectiveRemaining,
            currency: input.currency,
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

  const tags = parseTagsFromFormData(formData);

  const { data: updatedRow, error: updateError } = await supabase
    .from("vault_items")
    .update({
      title: input.title,
      merchant_or_issuer: input.merchantOrIssuer,
      status: nextStatus,
      expires_at: input.expiresAt,
      notes: input.notes,
      tags,
      metadata,
    })
    .eq("id", input.id)
    .select(
      "id, item_type, title, merchant_or_issuer, status, expires_at, notes, tags, metadata, created_by_name, created_at"
    )
    .single();

  if (updateError || !updatedRow) {
    console.error("[updateVaultItemAction] Update failed:", updateError);
    return { error: "עדכון הפריט נכשל. נסה שוב." };
  }

  const existingAttachments = (existing.item_attachments ?? []) as AttachmentDbRow[];
  const removedSet = new Set(removedAttachmentIds);

  // Remove selected attachments (DB rows first, then Storage objects)
  let keptAttachments = existingAttachments;
  if (removedSet.size > 0) {
    const toRemove = existingAttachments.filter((att) => removedSet.has(att.id));
    if (toRemove.length > 0) {
      const idsToDelete = toRemove.map((a) => a.id);
      const pathsToDelete = toRemove.map((a) => a.storage_path);
      const { error: delAttError } = await supabase
        .from("item_attachments")
        .delete()
        .in("id", idsToDelete)
        .eq("item_id", input.id);

      if (!delAttError) {
        keptAttachments = existingAttachments.filter(
          (att) => !removedSet.has(att.id)
        );
        await supabase.storage.from(VAULT_STORAGE_BUCKET).remove(pathsToDelete);
      }
    }
  }

  let newAttachments: AttachmentDbRow[] = [];
  let signedUrlByPath = new Map<string, string>();
  let warning: string | undefined;

  if (newFiles.length > 0) {
    const uploaded = await uploadFilesForItem(supabase, input.id, newFiles);
    newAttachments = uploaded.attachments;
    signedUrlByPath = uploaded.signedUrlByPath;
    if (uploaded.failedCount > 0) {
      warning = `השינויים נשמרו, אך ${uploaded.failedCount} קבצים לא הועלו.`;
    }
  }

  const item = mapDbRowToVaultItem(
    {
      ...(updatedRow as unknown as VaultItemDbRow),
      item_attachments: [...keptAttachments, ...newAttachments],
    },
    signedUrlByPath
  );

  return { item, warning };
}

export async function addAttachmentsAction(
  itemId: string,
  formData: FormData
): Promise<{
  attachments?: VaultAttachment[];
  warning?: string;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לצרף קבצים." };
  }

  if (!uuidSchema.safeParse(itemId).success) {
    return { error: "מזהה פריט לא תקין." };
  }

  const files = extractUploadedFiles(formData);
  if (files.length === 0) {
    return { error: "לא נבחרו קבצים להעלאה." };
  }
  const fileError = validateUploadedFiles(files);
  if (fileError) {
    return { error: fileError };
  }

  const supabase = await createSupabaseServerClient();
  const uploaded = await uploadFilesForItem(supabase, itemId, files);

  if (uploaded.attachments.length === 0) {
    return { error: "העלאת הקבצים נכשלה. נסה שוב." };
  }

  const mapped: VaultAttachment[] = uploaded.attachments.map((att) => ({
    id: att.id,
    fileName: att.file_name,
    mimeType: att.mime_type,
    fileSizeBytes: Number(att.file_size_bytes) || 0,
    storagePath: att.storage_path,
    previewUrl: uploaded.signedUrlByPath.get(att.storage_path),
  }));

  return {
    attachments: mapped,
    warning:
      uploaded.failedCount > 0
        ? `${uploaded.failedCount} קבצים לא הועלו.`
        : undefined,
  };
}

const uploadedDescriptorSchema = z.object({
  storagePath: z.string().trim().min(3).max(400),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z
    .string()
    .trim()
    .refine((m) => ALLOWED_ATTACHMENT_MIME_TYPES.has(m), "פורמט קובץ לא נתמך."),
  fileSizeBytes: z.number().int().min(1).max(MAX_ATTACHMENT_BYTES),
});

/**
 * Registers metadata rows in `item_attachments` for files already uploaded
 * directly from the browser to the private Supabase Storage bucket (bypassing
 * Vercel's 4.5 MB Serverless Function payload cap) and returns fresh Signed URLs.
 */
export async function registerAttachmentsAction(
  itemId: string,
  descriptors: Array<{
    storagePath: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
  }>
): Promise<{
  attachments?: VaultAttachment[];
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לצרף קבצים." };
  }

  if (!uuidSchema.safeParse(itemId).success) {
    return { error: "מזהה פריט לא תקין." };
  }

  const parsed = z
    .array(uploadedDescriptorSchema)
    .min(1)
    .max(MAX_FILES_PER_UPLOAD)
    .safeParse(descriptors);

  if (!parsed.success) {
    return { error: "פרטי הקבצים שהועלו אינם תקינים." };
  }

  const expectedPrefix = `${itemId}/`;
  for (const desc of parsed.data) {
    if (
      !desc.storagePath.startsWith(expectedPrefix) ||
      desc.storagePath.includes("..")
    ) {
      return { error: "נתיב קובץ לא תקין." };
    }
  }

  const supabase = await createSupabaseServerClient();

  const { data: insertedRows, error: insertError } = await supabase
    .from("item_attachments")
    .insert(
      parsed.data.map((desc) => ({
        item_id: itemId,
        storage_path: desc.storagePath,
        file_name: desc.fileName,
        mime_type: desc.mimeType,
        file_size_bytes: desc.fileSizeBytes,
      }))
    )
    .select("id, item_id, storage_path, file_name, mime_type, file_size_bytes");

  if (insertError || !insertedRows || insertedRows.length === 0) {
    console.error("[registerAttachmentsAction] DB insert failed:", insertError);
    return { error: "שמירת פרטי הקבצים נכשלה. נסה שוב." };
  }

  const paths = insertedRows.map((row) => row.storage_path);
  const { data: signedData } = await supabase.storage
    .from(VAULT_STORAGE_BUCKET)
    .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS);

  const signedByPath = new Map<string, string>();
  for (const entry of signedData ?? []) {
    if (entry.path && entry.signedUrl) {
      signedByPath.set(entry.path, entry.signedUrl);
    }
  }

  const mapped: VaultAttachment[] = (insertedRows as AttachmentDbRow[]).map(
    (att) => ({
      id: att.id,
      fileName: att.file_name,
      mimeType: att.mime_type,
      fileSizeBytes: Number(att.file_size_bytes) || 0,
      storagePath: att.storage_path,
      previewUrl: signedByPath.get(att.storage_path),
    })
  );

  return { attachments: mapped };
}

export async function deleteAttachmentAction(
  itemId: string,
  attachmentId: string
): Promise<{ ok?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה להסיר קובץ." };
  }

  if (
    !uuidSchema.safeParse(itemId).success ||
    !uuidSchema.safeParse(attachmentId).success
  ) {
    return { error: "מזהה קובץ לא תקין." };
  }

  const supabase = await createSupabaseServerClient();
  const { data: row } = await supabase
    .from("item_attachments")
    .select("id, storage_path")
    .eq("id", attachmentId)
    .eq("item_id", itemId)
    .maybeSingle();

  if (!row) {
    return { error: "הקובץ לא נמצא." };
  }

  const { error: delError } = await supabase
    .from("item_attachments")
    .delete()
    .eq("id", attachmentId)
    .eq("item_id", itemId);

  if (delError) {
    console.error("[deleteAttachmentAction] Delete failed:", delError);
    return { error: "הסרת הקובץ נכשלה." };
  }

  if (row.storage_path) {
    await supabase.storage.from(VAULT_STORAGE_BUCKET).remove([row.storage_path]);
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
    .eq("item_id", itemId);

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
  note?: string
): Promise<{
  remainingBalance?: number;
  status?: "active" | "used";
  balanceHistory?: BalanceHistoryEntry[];
  lastBalanceCheckAt?: string;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
  }

  if (!uuidSchema.safeParse(itemId).success) {
    return { error: "מזהה פריט לא תקין." };
  }

  if (!Number.isFinite(amountSpent) || amountSpent <= 0) {
    return { error: "יש להזין סכום חיובי." };
  }

  const supabase = await createSupabaseServerClient();
  const { data: existing, error: fetchError } = await supabase
    .from("vault_items")
    .select("id, item_type, status, metadata, updated_at")
    .eq("id", itemId)
    .single();

  if (fetchError || !existing) {
    return { error: "הפריט לא נמצא." };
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
    .eq("updated_at", existing.updated_at)
    .select("id");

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
  };
}

export async function setBalanceAction(
  itemId: string,
  newBalance: number,
  options?: { note?: string; source?: "set" | "ai_sync" }
): Promise<{
  remainingBalance?: number;
  originalAmount?: number;
  status?: "active" | "used";
  balanceHistory?: BalanceHistoryEntry[];
  lastBalanceCheckAt?: string;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
  }

  if (!uuidSchema.safeParse(itemId).success) {
    return { error: "מזהה פריט לא תקין." };
  }

  if (!Number.isFinite(newBalance) || newBalance < 0) {
    return { error: "יש להזין יתרה תקינה (0 ומעלה)." };
  }

  const supabase = await createSupabaseServerClient();
  const { data: existing, error: fetchError } = await supabase
    .from("vault_items")
    .select("id, item_type, status, metadata, updated_at")
    .eq("id", itemId)
    .single();

  if (fetchError || !existing) {
    return { error: "הפריט לא נמצא." };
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
    .eq("updated_at", existing.updated_at)
    .select("id");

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
  };
}

export async function toggleUsedAction(itemId: string): Promise<{
  remainingBalance?: number;
  previousBalance?: number;
  status?: "active" | "used";
  balanceHistory?: BalanceHistoryEntry[];
  lastBalanceCheckAt?: string;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
  }

  if (!uuidSchema.safeParse(itemId).success) {
    return { error: "מזהה פריט לא תקין." };
  }

  const supabase = await createSupabaseServerClient();
  const { data: existing, error: fetchError } = await supabase
    .from("vault_items")
    .select("id, item_type, status, metadata, updated_at")
    .eq("id", itemId)
    .single();

  if (fetchError || !existing) {
    return { error: "הפריט לא נמצא." };
  }

  if (existing.item_type === "document") {
    return { error: "פעולה זו זמינה לשוברים וזיכויים בלבד." };
  }

  const meta = (existing.metadata ?? {}) as Record<string, unknown>;
  const nextUsed = existing.status !== "used";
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
    .eq("updated_at", existing.updated_at)
    .select("id");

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
  };
}

export async function deleteVaultItemAction(
  itemId: string
): Promise<{ ok?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
  }

  if (!uuidSchema.safeParse(itemId).success) {
    return { error: "מזהה פריט לא תקין." };
  }

  const supabase = await createSupabaseServerClient();

  const { data: attachments } = await supabase
    .from("item_attachments")
    .select("storage_path")
    .eq("item_id", itemId);

  const paths = (attachments ?? [])
    .map((a) => a.storage_path)
    .filter((p): p is string => Boolean(p));

  const { error: deleteError } = await supabase
    .from("vault_items")
    .delete()
    .eq("id", itemId);

  if (deleteError) {
    console.error("[deleteVaultItemAction] Delete failed:", deleteError);
    return { error: "מחיקת הפריט נכשלה." };
  }

  if (paths.length > 0) {
    const { error: storageError } = await supabase.storage
      .from(VAULT_STORAGE_BUCKET)
      .remove(paths);
    if (storageError) {
      console.error(
        "[deleteVaultItemAction] Storage cleanup warning:",
        storageError
      );
    }
  }

  return { ok: true };
}

export async function addFamilyMemberAction(input: {
  email: string;
  displayName: string;
  role: "admin" | "member";
}): Promise<{ member?: FamilyMember; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized" || auth.member.role !== "admin") {
    return { error: "רק מנהל משפחה יכול להוסיף חברים." };
  }

  const parsed = addMemberSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "הפרטים שהוזנו אינם תקינים.",
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("family_members")
    .insert({
      email: parsed.data.email,
      display_name: parsed.data.displayName,
      role: parsed.data.role,
    })
    .select("id, email, display_name, role, created_at")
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
      email: data.email,
      displayName: data.display_name,
      role: data.role === "admin" ? "admin" : "member",
      createdAt: data.created_at,
    },
  };
}

export async function removeFamilyMemberAction(
  memberId: string
): Promise<{ ok?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized" || auth.member.role !== "admin") {
    return { error: "רק מנהל משפחה יכול להסיר חברים." };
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
    .eq("id", memberId);

  if (error) {
    console.error("[removeFamilyMemberAction] Delete failed:", error);
    return { error: "הסרת חבר המשפחה נכשלה." };
  }

  return { ok: true };
}
