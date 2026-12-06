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
  DOCUMENT_CATEGORIES,
  isSafeHttpUrl,
  type VaultItem,
} from "@/types/vault";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
]);

const uuidSchema = z.string().uuid("מזהה פריט לא תקין.");

const createItemInputSchema = z.object({
  itemType: z.enum(["gift_card", "store_credit", "document"]),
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
    .enum(DOCUMENT_CATEGORIES as [string, ...string[]])
    .optional()
    .default("כללי"),
  ownerName: z.string().trim().max(80).optional(),
  referenceNumber: z.string().trim().max(100).optional(),
});

const addMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email("כתובת מייל לא תקינה"),
  displayName: z.string().trim().min(1, "יש להזין שם").max(60),
  role: z.enum(["admin", "member"]).default("member"),
});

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

  const input = parsed.data;
  const uploaded = formData.get("attachment");

  // Validate attachment BEFORE creating DB row so invalid files fail cleanly
  if (uploaded instanceof File && uploaded.size > 0) {
    if (uploaded.size > MAX_ATTACHMENT_BYTES) {
      return { error: "גודל הקובץ המצורף חייב להיות עד 10MB." };
    }
    const mimeType = uploaded.type || "image/jpeg";
    if (!ALLOWED_ATTACHMENT_MIME_TYPES.has(mimeType)) {
      return {
        error: "פורמט קובץ לא נתמך. ניתן לצרף JPG, PNG, WebP, HEIC או PDF.",
      };
    }
  }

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
      tags: [],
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

  const attachments: AttachmentDbRow[] = [];
  const signedUrlByPath = new Map<string, string>();
  let warning: string | undefined;

  if (uploaded instanceof File && uploaded.size > 0) {
    const mimeType = uploaded.type || "image/jpeg";
    const ext = sanitizeFileExt(uploaded.name, mimeType);
    const storagePath = `${insertedItem.id}/${crypto.randomUUID()}.${ext}`;
    const fileBuffer = Buffer.from(await uploaded.arrayBuffer());

    const { error: uploadError } = await supabase.storage
      .from(VAULT_STORAGE_BUCKET)
      .upload(storagePath, fileBuffer, {
        contentType: mimeType,
        upsert: false,
      });

    if (uploadError) {
      console.error("[createVaultItemAction] File upload failed:", uploadError);
      warning = "הפריט נשמר, אך העלאת הקובץ המצורף נכשלה.";
    } else {
      const [attResult, signedResult] = await Promise.all([
        supabase
          .from("item_attachments")
          .insert({
            item_id: insertedItem.id,
            storage_path: storagePath,
            file_name: uploaded.name || `attachment.${ext}`,
            mime_type: mimeType,
            file_size_bytes: uploaded.size,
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
      }
      if (signedResult.data?.signedUrl) {
        signedUrlByPath.set(storagePath, signedResult.data.signedUrl);
      }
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
  amountSpent: number
): Promise<{
  remainingBalance?: number;
  status?: "active" | "used";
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

  // Optimistic concurrency check on `updated_at` prevents concurrent lost updates
  const { data: updatedRows, error: updateError } = await supabase
    .from("vault_items")
    .update({
      status: nextStatus,
      metadata: {
        ...meta,
        remainingBalance: nextBalance,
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

  return { remainingBalance: nextBalance, status: nextStatus };
}

export async function toggleUsedAction(itemId: string): Promise<{
  remainingBalance?: number;
  previousBalance?: number;
  status?: "active" | "used";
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

  const nextMeta: Record<string, unknown> = {
    ...meta,
    remainingBalance: nextBalance,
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

  // Delete DB row FIRST so a DB failure never leaves dangling broken attachment refs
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
