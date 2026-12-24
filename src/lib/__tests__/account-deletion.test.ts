import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { executeAccountDeletion } from "@/lib/account-deletion";

/**
 * In-memory Postgres-like mock that faithfully implements SQL ILIKE wildcards
 * (`_` = any 1 char, `%` = any sequence) vs exact `.eq()` equality so tests
 * catch any regression back to SQL ILIKE on user emails immediately.
 */
function sqlIlikeMatches(value: string, pattern: string): boolean {
  const escaped = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/_/g, ".")
    .replace(/%/g, ".*");
  return new RegExp(`^${escaped}$`, "i").test(value);
}

function createAccountDeletionMockDb(options?: { failTable?: string }) {
  const db = {
    households: [
      { id: "hh-shared", name: "הכספת המשותפת" },
      { id: "hh-solo", name: "הכספת האישית" },
    ],
    family_members: [
      { household_id: "hh-shared", email: "a_b@example.com", role: "member" },
      { household_id: "hh-shared", email: "a%b@example.com", role: "member" },
      { household_id: "hh-shared", email: "acb@example.com", role: "admin" },
      { household_id: "hh-shared", email: "axyzb@example.com", role: "member" },
      { household_id: "hh-solo", email: "a_b@example.com", role: "admin" },
    ],
    push_subscriptions: [
      { id: "p1", household_id: "hh-shared", member_email: "a_b@example.com" },
      { id: "p2", household_id: "hh-shared", member_email: "acb@example.com" },
      { id: "p3", household_id: "hh-shared", member_email: "a%b@example.com" },
      { id: "p4", household_id: "hh-shared", member_email: "axyzb@example.com" },
    ],
    family_intake_tokens: [
      { id: "i1", household_id: "hh-shared", member_email: "a_b@example.com" },
      { id: "i2", household_id: "hh-shared", member_email: "acb@example.com" },
      { id: "i3", household_id: "hh-shared", member_email: "a%b@example.com" },
      { id: "i4", household_id: "hh-shared", member_email: "axyzb@example.com" },
    ],
    family_mcp_tokens: [
      { id: "m1", household_id: "hh-shared", member_email: "a_b@example.com" },
      { id: "m2", household_id: "hh-shared", member_email: "acb@example.com" },
      { id: "m3", household_id: "hh-shared", member_email: "a%b@example.com" },
      { id: "m4", household_id: "hh-shared", member_email: "axyzb@example.com" },
    ],
    item_attachments: [
      { household_id: "hh-solo", storage_path: "hh-solo/item-1/receipt.pdf" },
    ],
  };

  const deletedStoragePaths: string[] = [];
  const deletedAuthUserIds: string[] = [];
  let ilikeCalled = false;

  const client = {
    from(table: keyof typeof db) {
      type Filter =
        | { op: "eq"; col: string; val: unknown }
        | { op: "ilike"; col: string; val: string }
        | { op: "in"; col: string; vals: unknown[] };

      const filters: Filter[] = [];
      let isDelete = false;

      const matches = (row: Record<string, unknown>) =>
        filters.every((f) => {
          if (f.op === "eq") return row[f.col] === f.val;
          if (f.op === "ilike") {
            return sqlIlikeMatches(String(row[f.col] ?? ""), f.val);
          }
          return f.vals.includes(row[f.col]);
        });

      const run = () => {
        if (isDelete && options?.failTable === table) {
          return {
            data: null,
            error: { code: "XX000", message: "transient db error" },
          };
        }
        const rows = db[table] as Array<Record<string, unknown>>;
        if (isDelete) {
          const remaining: Array<Record<string, unknown>> = [];
          const removed: Array<Record<string, unknown>> = [];
          for (const row of rows) {
            if (matches(row)) removed.push(row);
            else remaining.push(row);
          }
          (db[table] as Array<Record<string, unknown>>) = remaining;
          return { data: removed, error: null };
        }
        return { data: rows.filter(matches), error: null };
      };

      const builder = {
        select() {
          return builder;
        },
        delete() {
          isDelete = true;
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push({ op: "eq", col, val });
          return builder;
        },
        ilike(col: string, val: string) {
          ilikeCalled = true;
          filters.push({ op: "ilike", col, val });
          return builder;
        },
        in(col: string, vals: unknown[]) {
          filters.push({ op: "in", col, vals });
          return builder;
        },
        maybeSingle() {
          const res = run();
          return Promise.resolve({
            data: res.data ? (res.data[0] ?? null) : null,
            error: res.error,
          });
        },
        then(
          onFulfilled: (value: unknown) => unknown,
          onRejected?: (reason: unknown) => unknown
        ) {
          return Promise.resolve(run()).then(onFulfilled, onRejected);
        },
      };

      return builder;
    },
    storage: {
      from() {
        return {
          list: async () => ({ data: [], error: null }),
          remove: async (paths: string[]) => {
            deletedStoragePaths.push(...paths);
            return { data: paths, error: null };
          },
        };
      },
    },
    auth: {
      admin: {
        deleteUser: async (userId: string) => {
          deletedAuthUserIds.push(userId);
          return { data: { user: null }, error: null };
        },
      },
    },
  } as unknown as SupabaseClient;

  return {
    client,
    db,
    deletedStoragePaths,
    deletedAuthUserIds,
    wasIlikeCalled: () => ilikeCalled,
  };
}

describe("executeAccountDeletion (Issue #55 exact-email security)", () => {
  it("deleting a_b@example.com NEVER deletes acb@example.com memberships, push subscriptions, or API tokens", async () => {
    const mock = createAccountDeletionMockDb();

    const result = await executeAccountDeletion({
      adminClient: mock.client,
      userId: "user-attacker-1",
      normalizedEmail: "a_b@example.com",
    });

    assert.equal(result.ok, true);
    assert.equal(mock.wasIlikeCalled(), false);

    assert.deepEqual(
      mock.db.family_members
        .filter((m) => m.household_id === "hh-shared")
        .map((m) => m.email),
      ["a%b@example.com", "acb@example.com", "axyzb@example.com"]
    );
    assert.ok(
      mock.db.push_subscriptions.some((r) => r.member_email === "acb@example.com")
    );
    assert.ok(
      mock.db.family_intake_tokens.some(
        (r) => r.member_email === "acb@example.com"
      )
    );
    assert.ok(
      mock.db.family_mcp_tokens.some((r) => r.member_email === "acb@example.com")
    );
    assert.deepEqual(mock.deletedStoragePaths, [
      "hh-solo/item-1/receipt.pdf",
    ]);
    assert.deepEqual(mock.deletedAuthUserIds, ["user-attacker-1"]);
  });

  it("deleting a%b@example.com NEVER deletes axyzb@example.com rows (% wildcard inert)", async () => {
    const mock = createAccountDeletionMockDb();

    const result = await executeAccountDeletion({
      adminClient: mock.client,
      userId: "user-attacker-pct",
      normalizedEmail: "a%b@example.com",
    });

    assert.equal(result.ok, true);
    assert.equal(mock.wasIlikeCalled(), false);
    assert.ok(
      mock.db.family_members.some((m) => m.email === "axyzb@example.com")
    );
    assert.ok(
      mock.db.family_mcp_tokens.some(
        (r) => r.member_email === "axyzb@example.com"
      )
    );
    assert.ok(
      !mock.db.family_members.some((m) => m.email === "a%b@example.com")
    );
  });

  it("aborts cleanly before removing membership or Auth user if credential cleanup fails", async () => {
    const mock = createAccountDeletionMockDb({
      failTable: "family_mcp_tokens",
    });

    const result = await executeAccountDeletion({
      adminClient: mock.client,
      userId: "user-retryable",
      normalizedEmail: "a%b@example.com",
    });

    assert.equal(result.ok, undefined);
    assert.ok(result.error);
    // Membership and Auth user remain intact so user can retry safely
    assert.ok(
      mock.db.family_members.some((m) => m.email === "a%b@example.com")
    );
    assert.deepEqual(mock.deletedAuthUserIds, []);
  });

  it("blocks deletion when caller is the sole admin of a shared household", async () => {
    const mock = createAccountDeletionMockDb();

    const result = await executeAccountDeletion({
      adminClient: mock.client,
      userId: "user-victim-admin",
      normalizedEmail: "acb@example.com",
    });

    assert.equal(result.ok, undefined);
    assert.ok(result.error?.includes("המנהל היחיד"));
    assert.deepEqual(mock.deletedAuthUserIds, []);
  });
});
