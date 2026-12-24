import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  MAX_GEMINI_MODEL_ATTEMPTS,
  resolveGeminiModelsToTry,
} from "@/lib/gemini-extract";
import {
  DEFAULT_STORAGE_QUOTA_BYTES,
  SCAN_TMP_MAX_BYTES,
  SCAN_TMP_MAX_OBJECTS,
  consumeHouseholdAiScanQuota,
  evaluateAiQuotaLimits,
  evaluateStorageReservation,
} from "@/lib/quotas";
import { drainStaleScanTempObjects } from "@/lib/scan-tmp-cleanup";

describe("Quota Hardening — Storage & _scan-tmp Boundaries (Issue #58)", () => {
  it("rejects _scan-tmp uploads exceeding object count or 60 MB ceiling (including parallel reservations)", () => {
    // 5 existing/reserved objects -> 6th upload rejected
    assert.deepEqual(
      evaluateStorageReservation({
        scope: "scan_tmp",
        usedBytes: 10 * 1024 * 1024,
        reservedBytes: 10 * 1024 * 1024,
        incomingBytes: 1 * 1024 * 1024,
        quotaBytes: SCAN_TMP_MAX_BYTES,
        usedObjects: 3,
        reservedObjects: 2,
        incomingObjects: 1,
        maxObjects: SCAN_TMP_MAX_OBJECTS,
      }),
      { allowed: false, reason: "SCAN_TMP_COUNT_LIMIT" }
    );

    // Parallel 35 MB + 30 MB exceeds 60 MB _scan-tmp cap -> 2nd rejected
    assert.deepEqual(
      evaluateStorageReservation({
        scope: "scan_tmp",
        usedBytes: 0,
        reservedBytes: 35 * 1024 * 1024,
        incomingBytes: 30 * 1024 * 1024,
        quotaBytes: SCAN_TMP_MAX_BYTES,
        usedObjects: 0,
        reservedObjects: 1,
        incomingObjects: 1,
        maxObjects: SCAN_TMP_MAX_OBJECTS,
      }),
      { allowed: false, reason: "SCAN_TMP_BYTES_LIMIT" }
    );

    // Single 50 MB PDF into empty _scan-tmp passes
    assert.deepEqual(
      evaluateStorageReservation({
        scope: "scan_tmp",
        usedBytes: 0,
        reservedBytes: 0,
        incomingBytes: 50 * 1024 * 1024,
        quotaBytes: SCAN_TMP_MAX_BYTES,
        usedObjects: 0,
        reservedObjects: 0,
        incomingObjects: 1,
        maxObjects: SCAN_TMP_MAX_OBJECTS,
      }),
      { allowed: true, reason: "OK" }
    );
  });

  it("prevents normal vault quota overshoot via single oversized file or parallel reservations", () => {
    const quota = DEFAULT_STORAGE_QUOTA_BYTES; // 250 MB

    // 220 MB used + 40 MB single file -> rejected (even though used < quota!)
    assert.deepEqual(
      evaluateStorageReservation({
        scope: "vault",
        usedBytes: 220 * 1024 * 1024,
        reservedBytes: 0,
        incomingBytes: 40 * 1024 * 1024,
        quotaBytes: quota,
      }),
      { allowed: false, reason: "VAULT_QUOTA_EXCEEDED" }
    );

    // Parallel uploads: 100 MB used + 120 MB already reserved by upload #1 -> 40 MB upload #2 rejected
    assert.deepEqual(
      evaluateStorageReservation({
        scope: "vault",
        usedBytes: 100 * 1024 * 1024,
        reservedBytes: 120 * 1024 * 1024,
        incomingBytes: 40 * 1024 * 1024,
        quotaBytes: quota,
      }),
      { allowed: false, reason: "VAULT_QUOTA_EXCEEDED" }
    );

    // Exact fit at 250 MB boundary succeeds
    assert.deepEqual(
      evaluateStorageReservation({
        scope: "vault",
        usedBytes: 200 * 1024 * 1024,
        reservedBytes: 20 * 1024 * 1024,
        incomingBytes: 30 * 1024 * 1024,
        quotaBytes: quota,
      }),
      { allowed: true, reason: "OK" }
    );
  });
});

describe("Quota Hardening — Per-User Persistence, Global Cap & Model Fallback Cap (Issue #58)", () => {
  it("blocks a user who deleted & recreated a fresh vault once per-user daily AI limit is hit", async () => {
    const userUsage = new Map<string, number>();
    const householdUsage = new Map<string, number>();
    let globalUsage = 0;

    // Stateful fake Supabase RPC implementing Migration 012's exact semantics
    const fakeClient = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        assert.equal(fn, "consume_ai_scan_quota_v2");
        const hh = String(args.p_household_id);
        const email = String(args.p_member_email).toLowerCase();
        const hhLimit = Number(args.p_household_limit);
        const userLimit = Number(args.p_user_limit);
        const globalLimit = Number(args.p_global_limit);
        const cost = Number(args.p_cost_units ?? 1);

        const evalRes = evaluateAiQuotaLimits({
          householdUsed: householdUsage.get(hh) ?? 0,
          userUsed: userUsage.get(email) ?? 0,
          globalUsed: globalUsage,
          householdLimit: hhLimit,
          userLimit,
          globalLimit,
          costUnits: cost,
        });

        if (!evalRes.allowed) {
          return {
            data: [
              {
                allowed: false,
                blocked_scope: evalRes.scope,
                used_count: evalRes.used,
                limit_value: evalRes.limit,
              },
            ],
            error: null,
          };
        }

        globalUsage += cost;
        userUsage.set(email, (userUsage.get(email) ?? 0) + cost);
        householdUsage.set(hh, (householdUsage.get(hh) ?? 0) + cost);

        return {
          data: [
            {
              allowed: true,
              blocked_scope: "ok",
              used_count: householdUsage.get(hh),
              limit_value: hhLimit,
            },
          ],
          error: null,
        };
      },
    } as unknown as SupabaseClient;

    // User exhausts all 20 scans in Vault #1
    for (let i = 0; i < 20; i += 1) {
      const res = await consumeHouseholdAiScanQuota("hh-1", fakeClient, {
        memberEmail: "abuser@gmail.com",
      });
      assert.equal(res.allowed, true);
    }

    // Attacker deletes Vault #1 (clearing householdUsage) and creates brand-new Vault #2
    householdUsage.delete("hh-1");

    const afterRecreate = await consumeHouseholdAiScanQuota("hh-2", fakeClient, {
      memberEmail: "abuser@gmail.com",
    });
    assert.equal(afterRecreate.allowed, false);
    assert.equal(afterRecreate.scope, "user");
    assert.ok(afterRecreate.errorHebrew?.includes("החשבון שלך"));
  });

  it("enforces operator-wide global daily AI budget cap across distinct users and vaults", () => {
    const blocked = evaluateAiQuotaLimits({
      householdUsed: 0,
      userUsed: 0,
      globalUsed: 500,
      householdLimit: 20,
      userLimit: 20,
      globalLimit: 500,
      costUnits: 1,
    });
    assert.deepEqual(blocked, {
      allowed: false,
      scope: "global",
      used: 500,
      limit: 500,
    });
  });

  it("caps Gemini fallback attempts at MAX_GEMINI_MODEL_ATTEMPTS (2) even with custom GEMINI_MODEL", () => {
    const models = resolveGeminiModelsToTry("gemini-custom-preview");
    assert.equal(models.length, MAX_GEMINI_MODEL_ATTEMPTS);
    assert.equal(models[0], "gemini-custom-preview");
  });
});

describe("Quota Hardening — Multi-Batch Stale _scan-tmp Drain & Migration 012 (Issue #58)", () => {
  it("drains 1,250 stale _scan-tmp objects completely across 3 batches without stalling at 500", async () => {
    const store = new Set<string>(
      Array.from({ length: 1250 }, (_, i) => `hh-1/_scan-tmp/file-${i}.pdf`)
    );
    const deleteChunkSizes: number[] = [];

    const result = await drainStaleScanTempObjects({
      batchSize: 500,
      deleteChunkSize: 100,
      maxBatches: 10,
      listStaleBatch: async (limit) => Array.from(store).slice(0, limit),
      removePaths: async (chunk) => {
        deleteChunkSizes.push(chunk.length);
        for (const p of chunk) store.delete(p);
        return { removedCount: chunk.length };
      },
    });

    assert.equal(result.totalRemoved, 1250);
    assert.equal(result.batchesProcessed, 3);
    assert.equal(result.drainedCompletely, true);
    assert.equal(store.size, 0);
    assert.ok(deleteChunkSizes.every((len) => len <= 100));
  });

  it("breaks safely without infinite looping when Storage fails to delete stubborn objects", async () => {
    const stubborn = Array.from({ length: 600 }, (_, i) => `hh-1/_scan-tmp/stuck-${i}.pdf`);
    const result = await drainStaleScanTempObjects({
      batchSize: 500,
      deleteChunkSize: 100,
      maxBatches: 10,
      listStaleBatch: async (limit) => stubborn.slice(0, limit),
      removePaths: async () => ({ removedCount: 0, error: true }),
    });

    assert.equal(result.totalRemoved, 0);
    assert.equal(result.batchesProcessed, 1);
    assert.equal(result.drainedCompletely, false);
  });

  it("reports drainedCompletely = false when a final partial batch fails to delete", async () => {
    const partialStubborn = ["hh-1/_scan-tmp/stuck-1.pdf", "hh-1/_scan-tmp/stuck-2.pdf"];
    const result = await drainStaleScanTempObjects({
      batchSize: 500,
      deleteChunkSize: 100,
      maxBatches: 10,
      listStaleBatch: async () => partialStubborn,
      removePaths: async () => ({ removedCount: 0, error: true }),
    });

    assert.equal(result.totalRemoved, 0);
    assert.equal(result.batchesProcessed, 1);
    assert.equal(result.drainedCompletely, false);
  });

  it("Migration 012 enforces volatile advisory-locked Storage RLS with incoming size, service_role-only AI quota, and per-member reservation caps", () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), "supabase/migrations/012_quota_hardening.sql"),
      "utf-8"
    );
    assert.ok(sql.includes("create table if not exists public.user_ai_usage_daily"));
    assert.ok(sql.includes("create table if not exists public.global_ai_usage_daily"));
    assert.ok(sql.includes("create table if not exists public.storage_upload_reservations"));
    assert.ok(sql.includes("function public.consume_ai_scan_quota_v2"));
    assert.ok(sql.includes("raise exception 'SERVICE_ROLE_REQUIRED'"));
    assert.ok(
      sql.includes(
        "revoke all on function public.consume_ai_scan_quota_v2(uuid, text, int, int, int, int, date) from authenticated"
      )
    );
    assert.ok(sql.includes("function public.reserve_household_storage"));
    assert.ok(sql.includes("MEMBER_RESERVATION_LIMIT"));
    assert.ok(sql.includes("function public.release_household_storage_reservation"));
    assert.ok(sql.includes("pg_advisory_xact_lock(hashtext('storage_upload:' || v_hid::text))"));
    assert.ok(sql.includes("pg_advisory_xact_lock(hashtext('create_household:' || v_email))"));
    assert.ok(sql.includes("coalesce((metadata ->> 'size')::bigint, 0)"));
    assert.ok(sql.includes("v_scan_tmp_quota_bytes constant bigint := 62914560"));
    assert.ok(sql.includes("v_scan_tmp_max_objects constant int := 5"));
  });
});
