import type { FamilyMember } from "@/lib/auth";
import {
  decryptSecretString,
  decryptVaultMetadataSecrets,
} from "@/lib/crypto/envelope";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  DEFAULT_VAULT_PAGE_SIZE,
  buildVaultPageResult,
  clampVaultPageLimit,
  type VaultAggregatesSnapshot,
  type VaultItemsPageResult,
} from "@/lib/vault-pagination";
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
  is_encrypted?: boolean | null;
  enc_iv?: string | null;
  enc_sealed_key?: string | null;
}

export interface VaultItemDbRow {
  id: string;
  household_id?: string;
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
  updated_at?: string | null;
  is_e2ee?: boolean | null;
  e2ee_payload?: string | null;
  e2ee_sealed_key?: string | null;
  item_attachments?: AttachmentDbRow[];
}

export interface VaultDecryptContext {
  householdId: string;
  dek: Buffer | null;
}

export function mapDbRowToVaultItem(
  row: VaultItemDbRow,
  signedUrlByPath?: Map<string, string>,
  decryptCtx?: VaultDecryptContext
): VaultItem {
  const attachments: VaultAttachment[] = (row.item_attachments ?? []).map(
    (att) => ({
      id: att.id,
      fileName: att.file_name,
      mimeType: att.mime_type,
      fileSizeBytes: Number(att.file_size_bytes) || 0,
      storagePath: att.storage_path,
      previewUrl: signedUrlByPath?.get(att.storage_path),
      ...(att.is_encrypted ? { isEncrypted: true } : {}),
      ...(att.enc_iv ? { encIv: att.enc_iv } : {}),
      ...(att.enc_sealed_key ? { encSealedKey: att.enc_sealed_key } : {}),
    })
  );

  const isE2ee = Boolean(row.is_e2ee && row.e2ee_payload);
  const decryptedNotes =
    !isE2ee && decryptCtx
      ? decryptSecretString(
          row.notes,
          decryptCtx.dek,
          decryptCtx.householdId,
          "notes"
        )
      : row.notes;

  const base = {
    id: row.id,
    title: row.title,
    merchantOrIssuer: row.merchant_or_issuer,
    status: row.status,
    expiresAt: row.expires_at,
    tags: normalizeTags(row.tags ?? []),
    notes: decryptedNotes ?? undefined,
    attachments,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    ...(row.updated_at ? { updatedAt: row.updated_at } : {}),
    ...(isE2ee ? { isE2ee: true } : {}),
    ...(row.e2ee_payload ? { e2eePayload: row.e2ee_payload } : {}),
    ...(row.e2ee_sealed_key ? { e2eeSealedKey: row.e2ee_sealed_key } : {}),
  };

  const rawMeta = (row.metadata ?? {}) as Record<string, unknown>;
  const meta =
    !isE2ee && decryptCtx
      ? decryptVaultMetadataSecrets(rawMeta, decryptCtx.dek, decryptCtx.householdId)
      : rawMeta;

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

const VAULT_ITEM_SELECT_WITH_ATTACHMENTS = `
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
      updated_at,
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
    `;

/**
 * Loads a paginated slice of vault items for the active household with exact
 * total row count (`count: "exact"`), eliminating PostgREST's silent 1,000-row
 * truncation cliff while transparently decrypting Option 1 envelope secrets.
 */
export async function listVaultItemsPage(
  householdId: string,
  dek: Buffer | null,
  options?: { offset?: number; limit?: number }
): Promise<VaultItemsPageResult> {
  const supabase = await createSupabaseServerClient();
  const offset = Math.max(0, Math.floor(options?.offset ?? 0));
  const limit = clampVaultPageLimit(options?.limit, DEFAULT_VAULT_PAGE_SIZE);

  const { data, count, error } = await supabase
    .from("vault_items")
    .select(VAULT_ITEM_SELECT_WITH_ATTACHMENTS, { count: "exact" })
    .eq("household_id", householdId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error || !data) {
    console.error("[vault-repository] Failed to load vault_items page:", error);
    throw new Error("לא הצלחנו לטעון את פריטי הכספת ממסד הנתונים.");
  }

  const rows = data as unknown as VaultItemDbRow[];
  const decryptCtx: VaultDecryptContext = { householdId, dek };
  const items = rows.map((row) => mapDbRowToVaultItem(row, undefined, decryptCtx));

  return buildVaultPageResult(items, count, offset, limit);
}

/**
 * Fetches a single vault item scoped strictly to `householdId` (used for
 * targeted Realtime `INSERT`/`UPDATE` sync without reloading the full vault).
 */
export async function getVaultItemById(
  householdId: string,
  itemId: string,
  dek: Buffer | null
): Promise<VaultItem | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("vault_items")
    .select(VAULT_ITEM_SELECT_WITH_ATTACHMENTS)
    .eq("household_id", householdId)
    .eq("id", itemId)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  const decryptCtx: VaultDecryptContext = { householdId, dek };
  return mapDbRowToVaultItem(
    data as unknown as VaultItemDbRow,
    undefined,
    decryptCtx
  );
}

/**
 * Loads exact SQL-computed household aggregates across ALL items (even >1,000)
 * using Migration 013's `get_household_vault_aggregates` RPC, returning `null`
 * gracefully if Migration 013 has not been applied yet.
 */
export async function getHouseholdVaultAggregates(
  householdId: string
): Promise<VaultAggregatesSnapshot | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "get_household_vault_aggregates",
      { p_household_id: householdId }
    );
    if (error || !data) {
      return null;
    }
    const row = (Array.isArray(data) ? data[0] : data) as {
      total_count?: number;
      active_vouchers_count?: number;
      documents_count?: number;
      balance_ils?: number | string;
      balance_usd?: number | string;
      balance_eur?: number | string;
      e2ee_count?: number;
    } | null;
    if (!row) return null;

    return {
      totalCount: Number(row.total_count) || 0,
      activeVouchersCount: Number(row.active_vouchers_count) || 0,
      documentsCount: Number(row.documents_count) || 0,
      totalsByCurrency: {
        ILS: Number(row.balance_ils) || 0,
        USD: Number(row.balance_usd) || 0,
        EUR: Number(row.balance_eur) || 0,
      },
      e2eeCount: Number(row.e2ee_count) || 0,
    };
  } catch {
    return null;
  }
}

/**
 * Backward-compatible helper returning the initial page of vault items.
 */
export async function listVaultItems(
  householdId: string,
  dek: Buffer | null
): Promise<VaultItem[]> {
  const page = await listVaultItemsPage(householdId, dek);
  return page.items;
}

export async function listFamilyMembers(
  householdId: string,
  householdName: string,
  encryptionMode: "standard" | "e2ee"
): Promise<FamilyMember[]> {
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase
    .from("family_members")
    .select("id, household_id, email, display_name, role, created_at")
    .eq("household_id", householdId)
    .order("role", { ascending: true })
    .order("created_at", { ascending: true });

  if (error || !data) {
    console.error("[vault-repository] Failed to load family_members:", error);
    return [];
  }

  return data.map((row) => ({
    id: row.id,
    householdId: row.household_id,
    householdName,
    encryptionMode,
    email: row.email,
    displayName: row.display_name,
    role: row.role === "admin" ? "admin" : "member",
    createdAt: row.created_at,
  }));
}
