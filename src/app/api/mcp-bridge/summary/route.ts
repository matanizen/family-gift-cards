import type { NextRequest } from "next/server";
import {
  authenticateMcpBridgeRequest,
  loadHouseholdItemsForMcp,
  mcpBridgeError,
  mcpBridgeJson,
} from "@/lib/mcp-bridge-auth";
import {
  buildMcpVaultSummary,
  getIsraelTodayIso,
} from "@/lib/mcp-bridge-format";

export const maxDuration = 30;

/**
 * Read-Only MCP Bridge: Vault Summary
 * GET /api/mcp-bridge/summary
 *
 * Returns high-level active balances by currency, document categories, tags,
 * and upcoming/expired items — strictly redacted (never exposes cardCode/pinCode).
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateMcpBridgeRequest(request);
  if (!auth.ok) return auth.response;

  try {
    const { items, totalInVault } = await loadHouseholdItemsForMcp(auth.ctx);
    const asOfDate = getIsraelTodayIso();
    const summary = buildMcpVaultSummary(
      items,
      auth.ctx.householdName,
      auth.ctx.encryptionMode,
      asOfDate,
      totalInVault
    );

    return mcpBridgeJson({ ok: true, ...summary });
  } catch (err) {
    console.error("[GET /api/mcp-bridge/summary] Unexpected error:", err);
    return mcpBridgeError("Failed to compute vault summary.", 500);
  }
}
