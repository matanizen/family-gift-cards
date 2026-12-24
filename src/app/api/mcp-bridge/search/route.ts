import type { NextRequest } from "next/server";
import {
  authenticateMcpBridgeRequest,
  loadHouseholdItemsForMcp,
  mcpBridgeError,
  mcpBridgeJson,
} from "@/lib/mcp-bridge-auth";
import {
  getIsraelTodayIso,
  mcpSearchQuerySchema,
  searchMcpVaultItems,
} from "@/lib/mcp-bridge-format";

export const maxDuration = 30;

/**
 * Read-Only MCP Bridge: Filtered & Redacted Vault Search
 * GET /api/mcp-bridge/search?q=<query>&type=<opt>&status=<opt>&category=<opt>&tag=<opt>&expiringWithinDays=<opt>&sort=<opt>&limit=<opt>
 *
 * Strictly redacted: never exposes raw `cardCode`, `pinCode`, or Storage URLs.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateMcpBridgeRequest(request);
  if (!auth.ok) return auth.response;

  const sp = request.nextUrl.searchParams;
  const parsed = mcpSearchQuerySchema.safeParse({
    q: sp.get("q") ?? undefined,
    type: sp.get("type") ?? sp.get("itemType") ?? undefined,
    status: sp.get("status") ?? undefined,
    category: sp.get("category") ?? undefined,
    tag: sp.get("tag") ?? undefined,
    expiringWithinDays: sp.get("expiringWithinDays") ?? undefined,
    sort: sp.get("sort") ?? undefined,
    limit: sp.get("limit") ?? undefined,
  });

  if (!parsed.success) {
    return mcpBridgeError(
      parsed.error.issues[0]?.message || "Invalid search query parameters.",
      400
    );
  }

  try {
    const {
      items: allItems,
      totalInVault,
      truncated,
    } = await loadHouseholdItemsForMcp(auth.ctx);
    const asOfDate = getIsraelTodayIso();
    const { totalMatches, items } = searchMcpVaultItems(
      allItems,
      parsed.data,
      asOfDate
    );

    return mcpBridgeJson({
      ok: true,
      asOfDate,
      householdName: auth.ctx.householdName,
      encryptionMode: auth.ctx.encryptionMode,
      totalInVault,
      truncated,
      totalMatches,
      returnedCount: items.length,
      items,
    });
  } catch (err) {
    console.error("[GET /api/mcp-bridge/search] Unexpected error:", err);
    return mcpBridgeError("Failed to search vault items.", 500);
  }
}
