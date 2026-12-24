import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  filterPendingDeletions,
  PendingDeletionQueue,
  restorePendingDeletion,
  UNDO_DELETE_WINDOW_MS,
} from "@/lib/pending-delete";
import type { VaultItem } from "@/types/vault";

function balanceItem(id: string, remainingBalance: number): VaultItem {
  return {
    id,
    itemType: "gift_card",
    title: `כרטיס ${id}`,
    merchantOrIssuer: "BUYME",
    status: "active",
    expiresAt: null,
    notes: "",
    tags: [],
    attachments: [],
    createdByName: "מתן",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    metadata: {
      originalAmount: 500,
      remainingBalance,
      currency: "ILS",
      cardCode: "BM-0000",
    },
  };
}

describe("pending delete (undo window)", () => {
  it("undo window is at least 5 seconds", () => {
    assert.ok(UNDO_DELETE_WINDOW_MS >= 5_000);
  });

  it("delete -> undo restores the exact item, balance and position, and never commits", () => {
    const items = [
      balanceItem("a", 100),
      balanceItem("b", 250.5),
      balanceItem("c", 40),
    ];
    const queue = new PendingDeletionQueue<VaultItem>();
    let commits = 0;

    const entry = queue.begin(items[1], 1, "household-1");
    assert.ok(entry);
    const afterDelete = items.filter((i) => i.id !== "b");
    assert.deepEqual(
      afterDelete.map((i) => i.id),
      ["a", "c"]
    );

    const undone = queue.undo("b");
    assert.ok(undone);
    const restored = restorePendingDeletion(afterDelete, undone);
    // Exact object back (same id/balance/attachments), at the original index.
    assert.equal(restored[1], items[1]);
    assert.deepEqual(
      restored.map((i) => i.id),
      ["a", "b", "c"]
    );
    const restoredBalance =
      restored[1].itemType === "gift_card"
        ? restored[1].metadata.remainingBalance
        : null;
    assert.equal(restoredBalance, 250.5);

    // Expiry after undo must not commit anything.
    if (queue.takeForCommit("b")) commits += 1;
    assert.equal(commits, 0);
  });

  it("delete -> expiry commits exactly once; undo after expiry is a no-op", () => {
    const items = [balanceItem("a", 100), balanceItem("b", 250)];
    const queue = new PendingDeletionQueue<VaultItem>();
    let commits = 0;
    const commit = (id: string) => {
      if (queue.takeForCommit(id)) commits += 1;
    };

    assert.ok(queue.begin(items[0], 0, "household-1"));
    commit("a"); // window expired
    commit("a"); // duplicate timer / dismiss race
    assert.equal(commits, 1);
    assert.equal(queue.undo("a"), null);
  });

  it("multiple deletes stack independently: undo one, the rest still commit", () => {
    const items = [
      balanceItem("a", 100),
      balanceItem("b", 200),
      balanceItem("c", 300),
      balanceItem("d", 400),
    ];
    const queue = new PendingDeletionQueue<VaultItem>();
    const committed: string[] = [];

    let current = [...items];
    for (const id of ["b", "c", "d"]) {
      const index = current.findIndex((i) => i.id === id);
      assert.ok(queue.begin(current[index], index, "household-1"));
      current = current.filter((i) => i.id !== id);
    }
    assert.deepEqual(
      current.map((i) => i.id),
      ["a"]
    );
    assert.equal(queue.size, 3);

    const undone = queue.undo("c");
    assert.ok(undone);
    current = restorePendingDeletion(current, undone);
    assert.deepEqual(
      current.map((i) => i.id),
      ["a", "c"]
    );

    for (const id of ["b", "c", "d"]) {
      const entry = queue.takeForCommit(id);
      if (entry) committed.push(entry.item.id);
    }
    assert.deepEqual(committed, ["b", "d"]);
    assert.equal(queue.size, 0);
  });

  it("duplicate delete of a pending item is a no-op", () => {
    const queue = new PendingDeletionQueue<VaultItem>();
    const item = balanceItem("a", 100);
    assert.ok(queue.begin(item, 0));
    assert.equal(queue.begin(item, 0), null);
    assert.equal(queue.size, 1);
  });

  it("realtime refresh during the window does not resurrect the item; after undo it passes through", () => {
    const items = [balanceItem("a", 100), balanceItem("b", 200)];
    const queue = new PendingDeletionQueue<VaultItem>();
    assert.ok(queue.begin(items[1], 1, "household-1"));

    // Server still has b until commit, so a refresh returns it — filtered out.
    assert.deepEqual(
      filterPendingDeletions(items, queue.ids()).map((i) => i.id),
      ["a"]
    );

    assert.ok(queue.undo("b"));
    assert.deepEqual(
      filterPendingDeletions(items, queue.ids()).map((i) => i.id),
      ["a", "b"]
    );
  });

  it("commit failure restores the exact item; restore never duplicates", () => {
    const items = [balanceItem("a", 100), balanceItem("b", 200)];
    const queue = new PendingDeletionQueue<VaultItem>();
    assert.ok(queue.begin(items[0], 0, "household-1"));

    const entry = queue.takeForCommit("a");
    assert.ok(entry);
    // Server delete failed -> put it back exactly as it was.
    const restored = restorePendingDeletion([items[1]], entry);
    assert.equal(restored[0], items[0]);
    // A refresh racing the restore already brought it back: no duplicate.
    assert.equal(restorePendingDeletion(restored, entry), restored);
  });

  it("drainAll returns every pending entry once (pagehide flush)", () => {
    const queue = new PendingDeletionQueue<VaultItem>();
    assert.ok(queue.begin(balanceItem("a", 100), 0, "household-1"));
    assert.ok(queue.begin(balanceItem("b", 200), 1, "household-1"));
    assert.deepEqual(
      queue.drainAll().map((e) => e.item.id),
      ["a", "b"]
    );
    assert.equal(queue.size, 0);
    assert.deepEqual(queue.drainAll(), []);
  });
});
