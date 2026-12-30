import { createHash } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, after, type NextRequest } from "next/server";
import { decryptSecretString } from "@/lib/crypto/envelope";
import { resolveHouseholdDek } from "@/lib/crypto/household-dek";
import { SERVICE_UNAVAILABLE_MESSAGE } from "@/lib/service-unavailable";
import { getSupabaseConfig } from "@/lib/supabase/config";
import {
  mapDbRowToVaultItem,
  type VaultDecryptContext,
  type VaultItemDbRow,
} from "@/lib/vault-repository";
import {
  normalizeDocumentCategory,
  normalizeTags,
  type VaultItem,
} from "@/types/vault";

const RATE_LIMIT_WINDOW_MS = 60_000;
const TOKEN_RATE_LIMIT_MAX = 60;
const IP_RATE_LIMIT_MAX = 120;
const MCP_BRIDGE_ITEM_LIMIT = 1000;

/**
 * Per-serverless-instance sliding-window burst limiters (token hash + client IP).
 * Note: In serverless deployments each warm instance maintains its own bucket;
 * global cross-instance rate limiting is enforced at the edge via Vercel Firewall
 * (see docs/OPERATIONS.md).
 */
const tokenRateBuckets = new Map<string, number[]>();
const ipRateBuckets = new Map<string, number[]>();

const NO_STORE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
};

const VAULT_ITEM_SELECT = `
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
 * Summary-only narrow select. The summary payload needs counts, balances,
 * categories, tags and at most 20 redacted alert items — it never needs
 * attachment rows, E2EE payloads, balance history, or decrypted notes/secrets.
 * Metadata is projected field-by-field via JSON paths so balanceHistory and
 * other metadata keys never leave Postgres. Secret fields are selected only
 * as ciphertext presence markers (hasCardCode/hasPinCode); they are never
 * decrypted or returned. attachmentCount comes from an embedded count
 * aggregate instead of joined attachment rows.
 */
export const MCP_SUMMARY_SELECT = `
  id,
  item_type,
  title,
  merchant_or_issuer,
  status,
  expires_at,
  notes,
  tags,
  created_by_name,
  created_at,
  updated_at,
  is_e2ee,
  meta_original_amount:metadata->originalAmount,
  meta_remaining_balance:metadata->remainingBalance,
  meta_currency:metadata->>currency,
  meta_card_code:metadata->>cardCode,
  meta_pin_code:metadata->>pinCode,
  meta_redeem_url:metadata->>redeemUrl,
  meta_branch:metadata->>branch,
  meta_last_balance_check_at:metadata->>lastBalanceCheckAt,
  meta_document_category:metadata->>documentCategory,
  meta_owner_name:metadata->>ownerName,
  meta_reference_number:metadata->>referenceNumber,
  item_attachments(count)
`;

interface McpSummaryDbRow {
  id: string;
  item_type: "gift_card" | "store_credit" | "document";
  title: string;
  merchant_or_issuer: string;
  status: VaultItem["status"];
  expires_at: string | null;
  notes: string | null;
  tags: string[] | null;
  created_by_name: string;
  created_at: string;
  updated_at?: string | null;
  is_e2ee?: boolean | null;
  meta_original_amount: number | string | null;
  meta_remaining_balance: number | string | null;
  meta_currency: string | null;
  meta_card_code: string | null;
  meta_pin_code: string | null;
  meta_redeem_url: string | null;
  meta_branch: string | null;
  meta_last_balance_check_at: string | null;
  meta_document_category: string | null;
  meta_owner_name: string | null;
  meta_reference_number: string | null;
  item_attachments?: Array<{ count: number }> | null;
}

// Presence sentinel: summary redaction only ever emits hasNotes/hasCardCode/
// hasPinCode booleans, so the real secret never needs to exist in memory here.
const PRESENT = "present";

function mapSummaryRowToVaultItem(
  row: McpSummaryDbRow,
  ctx: McpBridgeAuthContext
): VaultItem {
  const isE2ee = Boolean(row.is_e2ee);
  const attachmentCount = isE2ee
    ? 0
    : Number(row.item_attachments?.[0]?.count) || 0;
  const base = {
    id: row.id,
    title: row.title,
    merchantOrIssuer: row.merchant_or_issuer,
    status: row.status,
    expiresAt: row.expires_at,
    tags: normalizeTags(row.tags ?? []),
    notes: row.notes?.trim() ? PRESENT : undefined,
    // Summary redaction uses only attachments.length; no rows are loaded.
    attachments: Array.from({ length: attachmentCount }, (_, i) => ({
      id: `count-${i}`,
      fileName: "",
      mimeType: "",
      fileSizeBytes: 0,
      storagePath: "",
    })),
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    ...(row.updated_at ? { updatedAt: row.updated_at } : {}),
    ...(isE2ee ? { isE2ee: true } : {}),
  };
  const currency =
    row.meta_currency === "USD" || row.meta_currency === "EUR"
      ? row.meta_currency
      : "ILS";
  if (row.item_type === "gift_card") {
    return {
      ...base,
      itemType: "gift_card",
      metadata: {
        originalAmount: Number(row.meta_original_amount) || 0,
        remainingBalance: Number(row.meta_remaining_balance) || 0,
        currency,
        cardCode: row.meta_card_code?.trim() ? PRESENT : undefined,
        pinCode: row.meta_pin_code?.trim() ? PRESENT : undefined,
        redeemUrl: row.meta_redeem_url ?? undefined,
        lastBalanceCheckAt: row.meta_last_balance_check_at ?? undefined,
      },
    };
  }
  if (row.item_type === "store_credit") {
    return {
      ...base,
      itemType: "store_credit",
      metadata: {
        originalAmount: Number(row.meta_original_amount) || 0,
        remainingBalance: Number(row.meta_remaining_balance) || 0,
        currency,
        cardCode: row.meta_card_code?.trim() ? PRESENT : undefined,
        branch: row.meta_branch ?? undefined,
        lastBalanceCheckAt: row.meta_last_balance_check_at ?? undefined,
      },
    };
  }
  // referenceHint (last 4) is the one summary field needing plaintext, and
  // only for active documents that can appear in expiry alerts. Decrypt just
  // those, not every secret of every item.
  const needsReferenceHint =
    !isE2ee && row.status === "active" && Boolean(row.expires_at);
  const referenceNumber = needsReferenceHint
    ? (decryptSecretString(
        row.meta_reference_number,
        ctx.dek,
        ctx.householdId,
        "referenceNumber"
      ) ?? undefined)
    : row.meta_reference_number?.trim()
      ? PRESENT
      : undefined;
  return {
    ...base,
    itemType: "document",
    metadata: {
      documentCategory: normalizeDocumentCategory(row.meta_document_category),
      ownerName: row.meta_owner_name ?? undefined,
      referenceNumber,
    },
  };
}

export interface McpBridgeAuthContext {
  supabase: SupabaseClient;
  householdId: string;
  householdName: string;
  encryptionMode: "standard" | "e2ee";
  memberEmail: string;
  dek: Buffer | null;
}

export interface LoadedMcpHouseholdItems {
  items: VaultItem[];
  totalInVault: number;
  truncated: boolean;
}

export function mcpBridgeJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export function mcpBridgeError(message: string, status: number): NextResponse {
  return mcpBridgeJson({ ok: false, error: message }, status);
}

function checkSlidingWindow(
  buckets: Map<string, number[]>,
  key: string,
  maxRequests: number,
  nowMs: number
): boolean {
  if (buckets.size > 300) {
    for (const [entryKey, stamps] of buckets.entries()) {
      const fresh = stamps.filter((ts) => nowMs - ts < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) buckets.delete(entryKey);
      else buckets.set(entryKey, fresh);
    }
  }
  const recent = (buckets.get(key) ?? []).filter(
    (ts) => nowMs - ts < RATE_LIMIT_WINDOW_MS
  );
  if (recent.length >= maxRequests) {
    buckets.set(key, recent);
    return true;
  }
  recent.push(nowMs);
  buckets.set(key, recent);
  return false;
}

export function resetMcpBridgeRateLimitsForTest(): void {
  tokenRateBuckets.clear();
  ipRateBuckets.clear();
}

function extractClientIp(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;
  const realIp = headers.get("x-real-ip")?.trim();
  return realIp || null;
}

function extractRawReadToken(headers: Headers): string | null {
  const authHeader = headers.get("authorization")?.trim() ?? "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token.length >= 16 && token.length <= 200) return token;
  }
  const customHeader = headers.get("x-vault-read-token")?.trim() ?? "";
  if (customHeader.length >= 16 && customHeader.length <= 200) {
    return customHeader;
  }
  return null;
}

export interface AuthenticateMcpBridgeDeps {
  supabase: SupabaseClient;
  resolveDek?: typeof resolveHouseholdDek;
  scheduleBackground?: (task: () => Promise<void>) => void;
  nowMs?: number;
}

/**
 * Core authentication & authorization routine (injectable for integration tests).
 * Enforces IP & token burst limits before DB lookup, verifies SHA-256 token hash
 * and `expires_at`, confirms active `family_members` membership, and unwraps the
 * household's Tier-1 DEK.
 */
export async function authenticateMcpBridgeWithClient(
  headers: Headers,
  deps: AuthenticateMcpBridgeDeps
): Promise<
  | { ok: true; ctx: McpBridgeAuthContext }
  | { ok: false; status: number; error: string }
> {
  const nowMs = deps.nowMs ?? Date.now();

  const clientIp = extractClientIp(headers);
  if (
    clientIp &&
    checkSlidingWindow(ipRateBuckets, clientIp, IP_RATE_LIMIT_MAX, nowMs)
  ) {
    return {
      ok: false,
      status: 429,
      error: "IP rate limit exceeded. Please retry in a minute.",
    };
  }

  const rawToken = extractRawReadToken(headers);
  if (!rawToken) {
    return {
      ok: false,
      status: 401,
      error: "Missing read-only Bearer token (Authorization: Bearer <token>).",
    };
  }

  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  if (
    checkSlidingWindow(tokenRateBuckets, tokenHash, TOKEN_RATE_LIMIT_MAX, nowMs)
  ) {
    return {
      ok: false,
      status: 429,
      error:
        "Rate limit exceeded (max 60 read requests per minute per token per instance).",
    };
  }

  const { supabase } = deps;

  const { data: tokenRow, error: tokenErr } = await supabase
    .from("family_mcp_tokens")
    .select("id, household_id, member_email, expires_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (tokenErr || !tokenRow || !tokenRow.household_id) {
    return {
      ok: false,
      status: 401,
      error: "Invalid or revoked MCP read token.",
    };
  }

  if (tokenRow.expires_at) {
    const expiresMs = Date.parse(tokenRow.expires_at as string);
    if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
      return {
        ok: false,
        status: 401,
        error:
          "MCP read token has expired. Generate a new token in Family Vault Settings.",
      };
    }
  }

  const tokenId = tokenRow.id as string;
  const householdId = tokenRow.household_id as string;
  const memberEmail = (tokenRow.member_email as string).toLowerCase();

  const [memberRes, householdRes] = await Promise.all([
    supabase
      .from("family_members")
      .select("email")
      .eq("household_id", householdId)
      .eq("email", memberEmail)
      .maybeSingle(),
    supabase
      .from("households")
      .select("id, name, wrapped_dek, encryption_mode")
      .eq("id", householdId)
      .maybeSingle(),
  ]);

  if (
    memberRes.error ||
    !memberRes.data ||
    householdRes.error ||
    !householdRes.data
  ) {
    return {
      ok: false,
      status: 403,
      error: "Token owner is no longer an active member of this household.",
    };
  }

  const encryptionMode: "standard" | "e2ee" =
    householdRes.data.encryption_mode === "e2ee" ? "e2ee" : "standard";
  const householdName =
    (householdRes.data.name as string | null)?.trim() || "הכספת המשפחתית";

  let dek: Buffer | null = null;
  if (encryptionMode === "standard") {
    const dekResolver = deps.resolveDek ?? resolveHouseholdDek;
    try {
      dek = await dekResolver({
        householdId,
        wrappedDek: (householdRes.data.wrapped_dek as string | null) ?? null,
        supabase,
        createIfMissing: false,
      });
    } catch (err) {
      console.error("[mcp-bridge] Failed resolving household DEK:", err);
      return {
        ok: false,
        status: 500,
        error: "Failed to decrypt household vault key on server.",
      };
    }
  }

  // Non-blocking last_used_at audit touch (explicitly checks Supabase error)
  const schedule = deps.scheduleBackground ?? ((fn) => after(fn));
  schedule(async () => {
    const { error: touchErr } = await supabase
      .from("family_mcp_tokens")
      .update({ last_used_at: new Date(nowMs).toISOString() })
      .eq("id", tokenId);
    if (touchErr) {
      console.warn(
        "[mcp-bridge] Failed updating last_used_at:",
        touchErr.message
      );
    }
  });

  return {
    ok: true,
    ctx: {
      supabase,
      householdId,
      householdName,
      encryptionMode,
      memberEmail,
      dek,
    },
  };
}

/**
 * Next.js Route Handler entrypoint for authenticating a read-only MCP Bridge request.
 */
export async function authenticateMcpBridgeRequest(
  request: NextRequest
): Promise<
  | { ok: true; ctx: McpBridgeAuthContext }
  | { ok: false; response: NextResponse }
> {
  // Fast pre-check before instantiating Supabase client (avoids 503 masking 401 in Demo mode)
  if (!extractRawReadToken(request.headers)) {
    return {
      ok: false,
      response: mcpBridgeError(
        "Missing read-only Bearer token (Authorization: Bearer <token>).",
        401
      ),
    };
  }

  const publicConfig = getSupabaseConfig();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!publicConfig.url || !serviceRoleKey) {
    console.error(
      "[mcp-bridge] SUPABASE_SERVICE_ROLE_KEY / Supabase URL is not configured."
    );
    return {
      ok: false,
      response: mcpBridgeError(SERVICE_UNAVAILABLE_MESSAGE, 503),
    };
  }

  const supabase = createClient(publicConfig.url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const result = await authenticateMcpBridgeWithClient(request.headers, {
    supabase,
  });
  if (!result.ok) {
    return {
      ok: false,
      response: mcpBridgeError(result.error, result.status),
    };
  }

  return { ok: true, ctx: result.ctx };
}

/**
 * Loads and transparently decrypts Tier-1 vault items strictly within the
 * authenticated household, returning exact total count & truncation status.
 */
export async function loadHouseholdItemsForMcp(
  ctx: McpBridgeAuthContext
): Promise<LoadedMcpHouseholdItems> {
  const { data, count, error } = await ctx.supabase
    .from("vault_items")
    .select(VAULT_ITEM_SELECT, { count: "exact" })
    .eq("household_id", ctx.householdId)
    .order("created_at", { ascending: false })
    .limit(MCP_BRIDGE_ITEM_LIMIT);

  if (error || !data) {
    console.error("[mcp-bridge] Failed querying vault_items:", error);
    throw new Error("Failed loading household vault items.");
  }

  const rows = data as unknown as VaultItemDbRow[];
  const decryptCtx: VaultDecryptContext = {
    householdId: ctx.householdId,
    dek: ctx.dek,
  };
  const items = rows.map((row) =>
    mapDbRowToVaultItem(row, undefined, decryptCtx)
  );
  const totalInVault =
    typeof count === "number" && count >= items.length ? count : items.length;

  return {
    items,
    totalInVault,
    truncated: totalInVault > items.length,
  };
}

/**
 * Summary loader: narrow projection, no attachment rows, no E2EE payloads,
 * no notes/secret decryption except referenceNumber for active documents
 * that can appear in expiry alerts. Response shape is unchanged.
 */
export async function loadSummaryItemsForMcp(
  ctx: McpBridgeAuthContext
): Promise<LoadedMcpHouseholdItems> {
  const { data, count, error } = await ctx.supabase
    .from("vault_items")
    .select(MCP_SUMMARY_SELECT, { count: "exact" })
    .eq("household_id", ctx.householdId)
    .order("created_at", { ascending: false })
    .limit(MCP_BRIDGE_ITEM_LIMIT);

  if (error || !data) {
    console.error("[mcp-bridge] Failed querying vault_items summary:", error);
    throw new Error("Failed loading household vault items.");
  }

  const rows = data as unknown as McpSummaryDbRow[];
  const items = rows.map((row) => mapSummaryRowToVaultItem(row, ctx));
  const totalInVault =
    typeof count === "number" && count >= items.length ? count : items.length;
  return {
    items,
    totalInVault,
    truncated: totalInVault > items.length,
  };
}

/**
 * Loads a single vault item strictly scoped to the authenticated household.
 */
export async function loadSingleItemForMcp(
  ctx: McpBridgeAuthContext,
  itemId: string
): Promise<VaultItem | null> {
  const { data, error } = await ctx.supabase
    .from("vault_items")
    .select(VAULT_ITEM_SELECT)
    .eq("id", itemId)
    .eq("household_id", ctx.householdId)
    .maybeSingle();

  if (error) {
    console.error("[mcp-bridge] Failed querying single vault_item:", error);
    throw new Error("Failed loading vault item.");
  }

  if (!data) return null;

  const row = data as unknown as VaultItemDbRow;
  const decryptCtx: VaultDecryptContext = {
    householdId: ctx.householdId,
    dek: ctx.dek,
  };
  return mapDbRowToVaultItem(row, undefined, decryptCtx);
}
