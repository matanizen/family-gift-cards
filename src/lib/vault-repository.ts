import type { FamilyMember } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  normalizeDocumentCategory,
  normalizeTags,
  type BalanceHistoryActionType,
  type BalanceHistoryEntry,
  type DocumentMetadata,
  type GiftCardMetadata,
  type StoreCreditMetadata,
  type VaultAttachment,
  type VaultItem,
  type VaultItemStatus,
} from "@/types/vault";

export const VAULT_STORAGE_BUCKET = "vault-files";
export const SIGNED_URL_TTL_SECONDS = 60 * 30; // 30 minutes

const VALID_HISTORY_TYPES = new Set<BalanceHistoryActionType>([
  "deduct",
  "set",
  "mark_used",
  "reactivate",
  "ai_sync",
]);

function parseBalanceHistory(
  raw: unknown
): BalanceHistoryEntry[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const entries: BalanceHistoryEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const type = obj.type as BalanceHistoryActionType;
    if (
      typeof obj.id !== "string" ||
      typeof obj.timestamp !== "string" ||
      !VALID_HISTORY_TYPES.has(type) ||
      typeof obj.previousBalance !== "number" ||
      typeof obj.newBalance !== "number" ||
      typeof obj.delta !== "number"
    ) {
      continue;
    }
    entries.push({
      id: obj.id,
      timestamp: obj.timestamp,
      type,
      previousBalance: obj.previousBalance,
      newBalance: obj.newBalance,
      delta: obj.delta,
      note: typeof obj.note === "string" ? obj.note : undefined,
      actorName: typeof obj.actorName === "string" ? obj.actorName : undefined,
    });
  }
  return entries.length > 0 ? entries : undefined;
}

export interface AttachmentDbRow {
  id: string;
  item_id: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  file_size_bytes: number;
}

export interface VaultItemDbRow {
  id: string;
  item_type: "gift_card" | "store_credit" | "document";
  title: string;
  merchant_or_issuer: string;
  status: VaultItemStatus;
  expires_at: string | null;
  notes: string | null;
  tags: string[] | null;
  metadata: Record<string, unknown> | null;
  created_by_name: string;
  created_at: string;
  item_attachments?: AttachmentDbRow[];
}

export function mapDbRowToVaultItem(
  row: VaultItemDbRow,
  signedUrlByPath?: Map<string, string>
): VaultItem {
  const attachments: VaultAttachment[] = (row.item_attachments ?? []).map(
    (att) => ({
      id: att.id,
      fileName: att.file_name,
      mimeType: att.mime_type,
      fileSizeBytes: Number(att.file_size_bytes) || 0,
      storagePath: att.storage_path,
      previewUrl: signedUrlByPath?.get(att.storage_path),
    })
  );

  const base = {
    id: row.id,
    title: row.title,
    merchantOrIssuer: row.merchant_or_issuer,
    status: row.status,
    expiresAt: row.expires_at,
    tags: normalizeTags(row.tags ?? []),
    notes: row.notes ?? undefined,
    attachments,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
  };

  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  const previousBalance =
    typeof meta.previousBalance === "number" &&
    Number.isFinite(meta.previousBalance)
      ? meta.previousBalance
      : undefined;
  const lastBalanceCheckAt =
    typeof meta.lastBalanceCheckAt === "string"
      ? meta.lastBalanceCheckAt
      : undefined;
  const balanceHistory = parseBalanceHistory(meta.balanceHistory);

  if (row.item_type === "gift_card") {
    const giftMeta: GiftCardMetadata = {
      originalAmount: Number(meta.originalAmount) || 0,
      remainingBalance: Number(meta.remainingBalance) || 0,
      previousBalance,
      currency:
        meta.currency === "USD" || meta.currency === "EUR"
          ? meta.currency
          : "ILS",
      cardCode: typeof meta.cardCode === "string" ? meta.cardCode : undefined,
      pinCode: typeof meta.pinCode === "string" ? meta.pinCode : undefined,
      redeemUrl:
        typeof meta.redeemUrl === "string" ? meta.redeemUrl : undefined,
      balanceCheckUrl:
        typeof meta.balanceCheckUrl === "string"
          ? meta.balanceCheckUrl
          : undefined,
      lastBalanceCheckAt,
      balanceHistory,
    };
    return { ...base, itemType: "gift_card", metadata: giftMeta };
  }

  if (row.item_type === "store_credit") {
    const creditMeta: StoreCreditMetadata = {
      originalAmount: Number(meta.originalAmount) || 0,
      remainingBalance: Number(meta.remainingBalance) || 0,
      previousBalance,
      currency:
        meta.currency === "USD" || meta.currency === "EUR"
          ? meta.currency
          : "ILS",
      cardCode: typeof meta.cardCode === "string" ? meta.cardCode : undefined,
      branch: typeof meta.branch === "string" ? meta.branch : undefined,
      receiptNumber:
        typeof meta.receiptNumber === "string" ? meta.receiptNumber : undefined,
      lastBalanceCheckAt,
      balanceHistory,
    };
    return { ...base, itemType: "store_credit", metadata: creditMeta };
  }

  const docMeta: DocumentMetadata = {
    documentCategory: normalizeDocumentCategory(
      typeof meta.documentCategory === "string" ? meta.documentCategory : null
    ),
    ownerName: typeof meta.ownerName === "string" ? meta.ownerName : undefined,
    referenceNumber:
      typeof meta.referenceNumber === "string"
        ? meta.referenceNumber
        : undefined,
  };
  return { ...base, itemType: "document", metadata: docMeta };
}

/**
 * Loads all family vault items from PostgreSQL (automatically scoped by RLS).
 *
 * Performance optimization: does NOT call `createSignedUrls()` during SSR
 * because grid cards never render attachment images — Signed URLs are fetched
 * lazily on demand when opening `ItemDetailSheet` (which also keeps them fresh
 * even after an iOS PWA stays suspended for >30 minutes).
 */
export async function listVaultItems(): Promise<VaultItem[]> {
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase
    .from("vault_items")
    .select(
      `
      id,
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
      item_attachments (
        id,
        item_id,
        storage_path,
        file_name,
        mime_type,
        file_size_bytes
      )
    `
    )
    .order("created_at", { ascending: false });

  if (error || !data) {
    console.error("[vault-repository] Failed to load vault_items:", error);
    throw new Error("לא הצלחנו לטעון את פריטי הכספת ממסד הנתונים.");
  }

  const rows = data as unknown as VaultItemDbRow[];
  return rows.map((row) => mapDbRowToVaultItem(row));
}

export async function listFamilyMembers(): Promise<FamilyMember[]> {
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase
    .from("family_members")
    .select("id, email, display_name, role, created_at")
    .order("role", { ascending: true })
    .order("created_at", { ascending: true });

  if (error || !data) {
    console.error("[vault-repository] Failed to load family_members:", error);
    return [];
  }

  return data.map((row) => ({
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role === "admin" ? "admin" : "member",
    createdAt: row.created_at,
  }));
}
