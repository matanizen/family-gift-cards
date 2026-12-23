import { createHash } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, after, type NextRequest } from "next/server";
import { resolveHouseholdDek } from "@/lib/crypto/household-dek";
import { getSupabaseConfig } from "@/lib/supabase/config";
import {
  mapDbRowToVaultItem,
  type VaultDecryptContext,
  type VaultItemDbRow,
} from "@/lib/vault-repository";
import type { VaultItem } from "@/types/vault";

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 60;
const bridgeRateBuckets = new Map<string, number[]>();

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

export function mcpBridgeJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export function mcpBridgeError(message: string, status: number): NextResponse {
  return mcpBridgeJson({ ok: false, error: message }, status);
}

function isRateLimited(tokenHash: string): boolean {
  const now = Date.now();
  if (bridgeRateBuckets.size > 200) {
    for (const [key, stamps] of bridgeRateBuckets.entries()) {
      const fresh = stamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) bridgeRateBuckets.delete(key);
      else bridgeRateBuckets.set(key, fresh);
    }
  }
  const recent = (bridgeRateBuckets.get(tokenHash) ?? []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    bridgeRateBuckets.set(tokenHash, recent);
    return true;
  }
  recent.push(now);
  bridgeRateBuckets.set(tokenHash, recent);
  return false;
}

function extractRawReadToken(request: NextRequest): string | null {
  const authHeader = request.headers.get("authorization")?.trim() ?? "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token.length >= 16 && token.length <= 200) return token;
  }
  const customHeader = request.headers.get("x-vault-read-token")?.trim() ?? "";
  if (customHeader.length >= 16 && customHeader.length <= 200) {
    return customHeader;
  }
  return null;
}

/**
 * Authenticates a read-only MCP Bridge request using a SHA-256 hashed token
 * from `public.family_mcp_tokens`, verifies active household membership,
 * enforces per-token burst rate limiting, and resolves the Tier-1 household DEK.
 */
export async function authenticateMcpBridgeRequest(
  request: NextRequest
): Promise<
  | { ok: true; ctx: McpBridgeAuthContext }
  | { ok: false; response: NextResponse }
> {
  const rawToken = extractRawReadToken(request);
  if (!rawToken) {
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
    return {
      ok: false,
      response: mcpBridgeError(
        "Family Vault MCP Bridge is not configured (missing SUPABASE_SERVICE_ROLE_KEY).",
        503
      ),
    };
  }

  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  if (isRateLimited(tokenHash)) {
    return {
      ok: false,
      response: mcpBridgeError(
        "Rate limit exceeded (max 60 read requests per minute per token).",
        429
      ),
    };
  }

  const supabase = createClient(publicConfig.url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: tokenRow, error: tokenErr } = await supabase
    .from("family_mcp_tokens")
    .select("id, household_id, member_email")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (tokenErr || !tokenRow || !tokenRow.household_id) {
    return {
      ok: false,
      response: mcpBridgeError("Invalid or revoked MCP read token.", 401),
    };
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
      response: mcpBridgeError(
        "Token owner is no longer an active member of this household.",
        403
      ),
    };
  }

  const encryptionMode: "standard" | "e2ee" =
    householdRes.data.encryption_mode === "e2ee" ? "e2ee" : "standard";
  const householdName =
    (householdRes.data.name as string | null)?.trim() || "הכספת המשפחתית";

  let dek: Buffer | null = null;
  if (encryptionMode === "standard") {
    try {
      dek = await resolveHouseholdDek({
        householdId,
        wrappedDek: (householdRes.data.wrapped_dek as string | null) ?? null,
        supabase,
        createIfMissing: false,
      });
    } catch (err) {
      console.error("[mcp-bridge] Failed resolving household DEK:", err);
      return {
        ok: false,
        response: mcpBridgeError(
          "Failed to decrypt household vault key on server.",
          500
        ),
      };
    }
  }

  // Non-blocking last_used_at audit touch
  after(async () => {
    try {
      await supabase
        .from("family_mcp_tokens")
        .update({ last_used_at: new Date().toISOString() })
        .eq("id", tokenId);
    } catch {
      // Best-effort audit timestamp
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
 * Loads and transparently decrypts all Tier-1 vault items strictly within the
 * authenticated household.
 */
export async function loadHouseholdItemsForMcp(
  ctx: McpBridgeAuthContext
): Promise<VaultItem[]> {
  const { data, error } = await ctx.supabase
    .from("vault_items")
    .select(VAULT_ITEM_SELECT)
    .eq("household_id", ctx.householdId)
    .order("created_at", { ascending: false })
    .limit(1000);

  if (error || !data) {
    console.error("[mcp-bridge] Failed querying vault_items:", error);
    throw new Error("Failed loading household vault items.");
  }

  const rows = data as unknown as VaultItemDbRow[];
  const decryptCtx: VaultDecryptContext = {
    householdId: ctx.householdId,
    dek: ctx.dek,
  };
  return rows.map((row) => mapDbRowToVaultItem(row, undefined, decryptCtx));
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
