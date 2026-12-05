"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAuthorizedFamilyMember, type FamilyMember } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  VAULT_STORAGE_BUCKET,
  mapDbRowToVaultItem,
  type AttachmentDbRow,
  type VaultItemDbRow,
} from "@/lib/vault-repository";
import { DOCUMENT_CATEGORIES, type VaultItem } from "@/types/vault";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

const createItemInputSchema = z.object({
  itemType: z.enum(["gift_card", "store_credit", "document"]),
  title: z.string().trim().min(1, "יש להזין כותרת").max(160),
  merchantOrIssuer: z.string().trim().min(1, "יש להזין חנות או גורם מנפיק").max(120),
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
  const ext = fileName.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (ext && ext.length <= 5) return ext;
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/webp") return "webp";
  if (mimeType === "application/pdf") return "pdf";
  return "jpg";
}

export async function createVaultItemAction(
  formData: FormData
): Promise<{ item?: VaultItem; error?: string }> {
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
  const metadata =
    input.itemType === "gift_card"
      ? {
          originalAmount: input.amount,
          remainingBalance: input.amount,
          currency: input.currency,
          ...(input.cardCode ? { cardCode: input.cardCode } : {}),
          ...(input.pinCode ? { pinCode: input.pinCode } : {}),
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

  const uploaded = formData.get("attachment");
  if (
    uploaded instanceof File &&
    uploaded.size > 0 &&
    uploaded.size <= MAX_ATTACHMENT_BYTES
  ) {
    const ext = sanitizeFileExt(uploaded.name, uploaded.type);
    const storagePath = `${insertedItem.id}/${crypto.randomUUID()}.${ext}`;
    const fileBuffer = Buffer.from(await uploaded.arrayBuffer());

    const { error: uploadError } = await supabase.storage
      .from(VAULT_STORAGE_BUCKET)
      .upload(storagePath, fileBuffer, {
        contentType: uploaded.type || "image/jpeg",
        upsert: false,
      });

    if (!uploadError) {
      const { data: attRow } = await supabase
        .from("item_attachments")
        .insert({
          item_id: insertedItem.id,
          storage_path: storagePath,
          file_name: uploaded.name || `attachment.${ext}`,
          mime_type: uploaded.type || "image/jpeg",
          file_size_bytes: uploaded.size,
        })
        .select("id, item_id, storage_path, file_name, mime_type, file_size_bytes")
        .single();

      if (attRow) {
        attachments.push(attRow as AttachmentDbRow);
        const { data: signed } = await supabase.storage
          .from(VAULT_STORAGE_BUCKET)
          .createSignedUrl(storagePath, 60 * 30);
        if (signed?.signedUrl) {
          signedUrlByPath.set(storagePath, signed.signedUrl);
        }
      }
    } else {
      console.error("[createVaultItemAction] File upload failed:", uploadError);
    }
  }

  revalidatePath("/");

  const item = mapDbRowToVaultItem(
    {
      ...(insertedItem as unknown as VaultItemDbRow),
      item_attachments: attachments,
    },
    signedUrlByPath
  );

  return { item };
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

  if (!Number.isFinite(amountSpent) || amountSpent <= 0) {
    return { error: "יש להזין סכום חיובי." };
  }

  const supabase = await createSupabaseServerClient();
  const { data: existing, error: fetchError } = await supabase
    .from("vault_items")
    .select("id, item_type, status, metadata")
    .eq("id", itemId)
    .single();

  if (fetchError || !existing) {
    return { error: "הפריט לא נמצא." };
  }

  const meta = (existing.metadata ?? {}) as Record<string, unknown>;
  const currentBalance = Number(meta.remainingBalance) || 0;
  const nextBalance = Math.max(
    0,
    Number((currentBalance - amountSpent).toFixed(2))
  );
  const nextStatus: "active" | "used" = nextBalance === 0 ? "used" : "active";

  const { error: updateError } = await supabase
    .from("vault_items")
    .update({
      status: nextStatus,
      metadata: {
        ...meta,
        remainingBalance: nextBalance,
      },
    })
    .eq("id", itemId);

  if (updateError) {
    console.error("[deductBalanceAction] Update failed:", updateError);
    return { error: "עדכון היתרה נכשל." };
  }

  revalidatePath("/");
  return { remainingBalance: nextBalance, status: nextStatus };
}

export async function toggleUsedAction(itemId: string): Promise<{
  remainingBalance?: number;
  status?: "active" | "used";
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
  }

  const supabase = await createSupabaseServerClient();
  const { data: existing, error: fetchError } = await supabase
    .from("vault_items")
    .select("id, status, metadata")
    .eq("id", itemId)
    .single();

  if (fetchError || !existing) {
    return { error: "הפריט לא נמצא." };
  }

  const meta = (existing.metadata ?? {}) as Record<string, unknown>;
  const nextUsed = existing.status !== "used";
  const currentBalance = Number(meta.remainingBalance) || 0;
  const originalAmount = Number(meta.originalAmount) || 0;
  const nextBalance = nextUsed
    ? 0
    : currentBalance > 0
      ? currentBalance
      : originalAmount;
  const nextStatus: "active" | "used" = nextUsed ? "used" : "active";

  const { error: updateError } = await supabase
    .from("vault_items")
    .update({
      status: nextStatus,
      metadata: {
        ...meta,
        remainingBalance: nextBalance,
      },
    })
    .eq("id", itemId);

  if (updateError) {
    console.error("[toggleUsedAction] Update failed:", updateError);
    return { error: "עדכון הסטטוס נכשל." };
  }

  revalidatePath("/");
  return { remainingBalance: nextBalance, status: nextStatus };
}

export async function deleteVaultItemAction(
  itemId: string
): Promise<{ ok?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
  }

  const supabase = await createSupabaseServerClient();

  // Fetch stored attachment paths first so we clean up Private Storage files too
  const { data: attachments } = await supabase
    .from("item_attachments")
    .select("storage_path")
    .eq("item_id", itemId);

  const paths = (attachments ?? [])
    .map((a) => a.storage_path)
    .filter((p): p is string => Boolean(p));

  if (paths.length > 0) {
    await supabase.storage.from(VAULT_STORAGE_BUCKET).remove(paths);
  }

  const { error: deleteError } = await supabase
    .from("vault_items")
    .delete()
    .eq("id", itemId);

  if (deleteError) {
    console.error("[deleteVaultItemAction] Delete failed:", deleteError);
    return { error: "מחיקת הפריט נכשלה." };
  }

  revalidatePath("/");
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

  revalidatePath("/");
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

  revalidatePath("/");
  return { ok: true };
}
