import { createHash } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, after, type NextRequest } from "next/server";
import { resolveHouseholdDek } from "@/lib/crypto/household-dek";
import { SERVICE_UNAVAILABLE_MESSAGE } from "@/lib/service-unavailable";
import { getSupabaseConfig } from "@/lib/supabase/config";
import {
  mapDbRowToVaultItem,
  type VaultDecryptContext,
  type VaultItemDbRow,
} from "@/lib/vault-repository";
import type { VaultItem } from "@/types/vault";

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
