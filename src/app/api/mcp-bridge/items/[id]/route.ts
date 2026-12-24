import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  authenticateMcpBridgeRequest,
  loadSingleItemForMcp,
  mcpBridgeError,
  mcpBridgeJson,
} from "@/lib/mcp-bridge-auth";
import {
  getIsraelTodayIso,
  redactVaultItemForMcp,
} from "@/lib/mcp-bridge-format";

export const maxDuration = 30;

const uuidSchema = z.string().uuid();

/**
 * Read-Only MCP Bridge: Single Redacted Vault Item Detail
 * GET /api/mcp-bridge/items/:id
 *
 * Scoped strictly to the token's household; returns redacted item details
 * including balance history and attachment metadata (never cardCode/pinCode/URLs).
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateMcpBridgeRequest(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return mcpBridgeError("Invalid item id (expected UUID).", 400);
  }

  try {
    const item = await loadSingleItemForMcp(auth.ctx, id);
    if (!item) {
      return mcpBridgeError("Vault item not found.", 404);
    }

    const asOfDate = getIsraelTodayIso();
    return mcpBridgeJson({
      ok: true,
      asOfDate,
      householdName: auth.ctx.householdName,
      encryptionMode: auth.ctx.encryptionMode,
      item: redactVaultItemForMcp(item, asOfDate, { includeDetail: true }),
    });
  } catch (err) {
    console.error("[GET /api/mcp-bridge/items/:id] Unexpected error:", err);
    return mcpBridgeError("Failed to load vault item.", 500);
  }
}
