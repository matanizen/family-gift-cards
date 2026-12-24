import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_VAULT_PAGE_SIZE,
  applyRealtimeVaultPatch,
  buildVaultPageResult,
  collectAllPaginatedItems,
  createDebouncedController,
  mergePaginatedVaultItems,
} from "@/lib/vault-pagination";
import type { VaultItem } from "@/types/vault";

function makeGiftCard(index: number, remainingBalance = 100): VaultItem {
  return {
    id: `item-${String(index).padStart(4, "0")}`,
    itemType: "gift_card",
    title: `שובר מתנה #${index}`,
    merchantOrIssuer: "BUYME",
    status: "active",
    expiresAt: null,
    createdByName: "מתן",
    tags: [],
    attachments: [],
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    metadata: {
      originalAmount: remainingBalance,
      remainingBalance,
      currency: "ILS",
    },
  };
}

describe("Vault Pagination & >1,000-Item Coverage (Issue #59)", () => {
  it("flags truncation accurately and reaches all 1,250 items across pages without silent 1,000-row drop", async () => {
    const dataset: VaultItem[] = Array.from({ length: 1250 }, (_, i) =>
      makeGiftCard(i + 1, 50)
    );

    // Page 1 of 250 out of 1,250 -> truncated = true, hasMore = true
    const page1 = buildVaultPageResult(
      dataset.slice(0, DEFAULT_VAULT_PAGE_SIZE),
      dataset.length,
      0,
      DEFAULT_VAULT_PAGE_SIZE
    );
    assert.equal(page1.items.length, 250);
    assert.equal(page1.totalCount, 1250);
    assert.equal(page1.truncated, true);
    assert.equal(page1.hasMore, true);

    // Collect all pages (as exportAllVaultItemsAction / Load All does)
    const collected = await collectAllPaginatedItems({
      pageSize: 500,
      fetchPage: async (offset, limit) => {
        const slice = dataset.slice(offset, offset + limit);
        const page = buildVaultPageResult(slice, dataset.length, offset, limit);
        return { items: page.items, hasMore: page.hasMore };
      },
    });

    assert.equal(collected.pagesFetched, 3);
    assert.equal(collected.items.length, 1250);
    assert.equal(collected.items[0].id, "item-0001");
    assert.equal(collected.items[1249].id, "item-1250");

    // Incremental merging preserves uniqueness and refreshes updated rows
    const updatedItem1 = makeGiftCard(1, 25);
    const merged = mergePaginatedVaultItems(page1.items, [
      updatedItem1,
      ...dataset.slice(250, 500),
    ]);
    assert.equal(merged.length, 500);
    assert.equal(
      merged[0].itemType === "gift_card" ? merged[0].metadata.remainingBalance : 0,
      25
    );
  });

  it("applies targeted Realtime DELETE, UPDATE, and INSERT patches without reloading the whole vault", () => {
    const initial = [makeGiftCard(1, 100), makeGiftCard(2, 200)];

    // DELETE removes only item-0001
    const afterDelete = applyRealtimeVaultPatch(initial, {
      eventType: "DELETE",
      itemId: "item-0001",
    });
    assert.equal(afterDelete.items.length, 1);
    assert.equal(afterDelete.items[0].id, "item-0002");
    assert.equal(afterDelete.countDelta, -1);

    // UPDATE replaces item-0002 in place
    const afterUpdate = applyRealtimeVaultPatch(afterDelete.items, {
      eventType: "UPDATE",
      item: makeGiftCard(2, 150),
    });
    assert.equal(afterUpdate.items.length, 1);
    assert.equal(afterUpdate.countDelta, 0);
    assert.equal(
      afterUpdate.items[0].itemType === "gift_card"
        ? afterUpdate.items[0].metadata.remainingBalance
        : 0,
      150
    );

    // INSERT prepends new item with countDelta +1
    const afterInsert = applyRealtimeVaultPatch(afterUpdate.items, {
      eventType: "INSERT",
      item: makeGiftCard(3, 300),
    });
    assert.equal(afterInsert.items.length, 2);
    assert.equal(afterInsert.items[0].id, "item-0003");
    assert.equal(afterInsert.countDelta, 1);
  });

  it("coalesces rapid snapshot writes via debounce and supports immediate flush on hide", async () => {
    let writeCount = 0;
    let lastValue = "";
    const controller = createDebouncedController(40);

    for (let i = 1; i <= 5; i += 1) {
      controller.schedule(() => {
        writeCount += 1;
        lastValue = `snapshot-${i}`;
      });
    }

    assert.equal(controller.hasPending(), true);
    assert.equal(writeCount, 0);

    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(writeCount, 1);
    assert.equal(lastValue, "snapshot-5");
    assert.equal(controller.hasPending(), false);

    // Flush executes immediately without waiting for timer
    controller.schedule(() => {
      writeCount += 1;
      lastValue = "snapshot-flushed";
    });
    controller.flush();
    assert.equal(writeCount, 2);
    assert.equal(lastValue, "snapshot-flushed");
    assert.equal(controller.hasPending(), false);
  });

  it("Migration 013 defines composite pagination index and member-gated SQL aggregates RPC", () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), "supabase/migrations/013_vault_aggregates_rpc.sql"),
      "utf-8"
    );
    assert.ok(sql.includes("idx_vault_items_household_created_id"));
    assert.ok(sql.includes("function public.get_household_vault_aggregates"));
    assert.ok(sql.includes("public.is_household_member(p_household_id)"));
    assert.ok(sql.includes("revoke all on function public.get_household_vault_aggregates"));
  });
});
