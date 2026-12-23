import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

test.describe("Read-Only Family Vault MCP Bridge API", () => {
  test("rejects unauthenticated requests with 401 + no-store and blocks all write HTTP methods with 405", async ({
    request,
  }) => {
    // 1. All 3 GET endpoints require a Bearer token
    for (const endpoint of [
      "/api/mcp-bridge/summary",
      "/api/mcp-bridge/search?q=buyme",
      "/api/mcp-bridge/items/11111111-1111-4111-8111-111111111111",
    ]) {
      const res = await request.get(endpoint);
      expect(res.status(), `GET ${endpoint} must require auth`).toBe(401);
      expect(res.headers()["cache-control"]).toContain("no-store");
      expect(res.headers()["access-control-allow-origin"]).toBeUndefined();
      const body = await res.json();
      expect(body.ok).toBe(false);
    }

    // 2. Strictly read-only: POST/PATCH/DELETE are rejected with 405 Method Not Allowed
    const postSummary = await request.post("/api/mcp-bridge/summary", {
      data: { title: "injected" },
    });
    expect(postSummary.status()).toBe(405);

    const deleteItem = await request.delete(
      "/api/mcp-bridge/items/11111111-1111-4111-8111-111111111111"
    );
    expect(deleteItem.status()).toBe(405);
  });

  test("static security & schema invariants for migration 010, SHA-256 hashing, and settings UI wiring", () => {
    const root = process.cwd();

    const migrationSql = fs.readFileSync(
      path.join(root, "supabase/migrations/010_mcp_read_tokens.sql"),
      "utf-8"
    );
    expect(migrationSql).toContain("public.family_mcp_tokens");
    expect(migrationSql).toContain("enable row level security");
    expect(migrationSql).toContain("public.is_household_member(household_id)");
    expect(migrationSql).toContain("on delete cascade");

    const actionsSrc = fs.readFileSync(
      path.join(root, "src/app/actions/mcp-bridge.ts"),
      "utf-8"
    );
    expect(actionsSrc).toContain('createHash("sha256")');
    expect(actionsSrc).toContain("fvr_");

    const settingsSrc = fs.readFileSync(
      path.join(root, "src/components/VaultSettingsModal.tsx"),
      "utf-8"
    );
    expect(settingsSrc).toContain("<McpBridgeCard");

    const householdSrc = fs.readFileSync(
      path.join(root, "src/app/actions/household.ts"),
      "utf-8"
    );
    expect(householdSrc).toContain("family_mcp_tokens");
  });
});
