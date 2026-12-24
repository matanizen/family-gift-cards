import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";

export const DEFAULT_DAILY_AI_SCANS_LIMIT = 20;
export const DEFAULT_USER_DAILY_AI_SCANS_LIMIT = 20;
export const DEFAULT_GLOBAL_DAILY_AI_SCANS_LIMIT = 500;
export const DEFAULT_STORAGE_QUOTA_BYTES = 250 * 1024 * 1024; // 250 MB
export const SCAN_TMP_MAX_BYTES = 60 * 1024 * 1024; // 60 MB ceiling for `_scan-tmp`
export const SCAN_TMP_MAX_OBJECTS = 5; // Max 5 staged `_scan-tmp` files per household

export function getDailyAiScanLimit(): number {
  const raw = process.env.HOUSEHOLD_DAILY_AI_SCANS_LIMIT?.trim();
  if (!raw) return DEFAULT_DAILY_AI_SCANS_LIMIT;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return DEFAULT_DAILY_AI_SCANS_LIMIT;
  }
  return Math.min(parsed, 10_000);
}

export function getUserDailyAiScanLimit(): number {
  const raw = process.env.USER_DAILY_AI_SCANS_LIMIT?.trim();
  if (!raw) return DEFAULT_USER_DAILY_AI_SCANS_LIMIT;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return DEFAULT_USER_DAILY_AI_SCANS_LIMIT;
  }
  return Math.min(parsed, 10_000);
}

export function getGlobalDailyAiScanLimit(): number {
  const raw = process.env.GLOBAL_DAILY_AI_SCANS_LIMIT?.trim();
  if (!raw) return DEFAULT_GLOBAL_DAILY_AI_SCANS_LIMIT;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return DEFAULT_GLOBAL_DAILY_AI_SCANS_LIMIT;
  }
  return Math.min(parsed, 1_000_000);
}

export function getDefaultStorageQuotaBytes(): number {
  const rawMb = process.env.HOUSEHOLD_STORAGE_QUOTA_MB?.trim();
  if (!rawMb) return DEFAULT_STORAGE_QUOTA_BYTES;
  const parsed = Number.parseInt(rawMb, 10);
  if (!Number.isFinite(parsed) || parsed < 10) {
    return DEFAULT_STORAGE_QUOTA_BYTES;
  }
  return Math.min(parsed, 100_000) * 1024 * 1024;
}

export function getIsraelUsageDateIso(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function formatBytesMb(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  const mb = safe / (1024 * 1024);
  if (mb >= 100) return `${Math.round(mb)} MB`;
  if (mb >= 10) return `${mb.toFixed(1)} MB`;
  return `${mb.toFixed(1)} MB`;
}

export type AiQuotaBlockScope = "ok" | "household" | "user" | "global";

export interface AiQuotaCheckResult {
  allowed: boolean;
  scope?: AiQuotaBlockScope;
  used: number;
  limit: number;
  remaining: number;
  errorHebrew?: string;
}

export interface StorageQuotaCheckResult {
  allowed: boolean;
  usedBytes: number;
  quotaBytes: number;
  errorHebrew?: string;
}

export interface ConsumeAiQuotaOptions {
  memberEmail?: string;
  costUnits?: number;
}

export function formatAiQuotaErrorHebrew(
  scope: AiQuotaBlockScope,
  limit: number
): string {
  if (scope === "global") {
    return "המערכת הגיעה זמנית למכסת הסריקות היומית הכוללת. ניתן להמשיך להזין פרטים ידנית, והמכסה תתאפס בחצות.";
  }
  if (scope === "user") {
    return `החשבון שלך הגיע למכסת הסריקות היומית (${limit} סריקות AI ביום). ניתן להמשיך להזין פרטים ידנית, והמכסה תתאפס בחצות.`;
  }
  return `הכספת הגיעה למכסת הסריקות היומית (${limit} סריקות AI ביום). ניתן להמשיך להזין פרטים ידנית, והמכסה תתאפס בחצות.`;
}

/**
 * Pure multi-tier AI quota evaluator matching Migration 012's SQL invariant
 * (`global -> user -> household`), ensuring vault delete/recreate cannot reset
 * per-user or operator-wide daily budgets.
 */
export function evaluateAiQuotaLimits(params: {
  householdUsed: number;
  userUsed: number;
  globalUsed: number;
  householdLimit: number;
  userLimit: number;
  globalLimit: number;
  costUnits?: number;
}): {
  allowed: boolean;
  scope: AiQuotaBlockScope;
  used: number;
  limit: number;
} {
  const cost = Math.max(1, Math.min(Math.floor(params.costUnits ?? 1), 10));
  if (params.globalUsed + cost > params.globalLimit) {
    return {
      allowed: false,
      scope: "global",
      used: params.globalUsed,
      limit: params.globalLimit,
    };
  }
  if (params.userUsed + cost > params.userLimit) {
    return {
      allowed: false,
      scope: "user",
      used: params.userUsed,
      limit: params.userLimit,
    };
  }
  if (params.householdUsed + cost > params.householdLimit) {
    return {
      allowed: false,
      scope: "household",
      used: params.householdUsed,
      limit: params.householdLimit,
    };
  }
  return {
    allowed: true,
    scope: "ok",
    used: params.householdUsed + cost,
    limit: params.householdLimit,
  };
}

/**
 * Pure storage reservation evaluator matching Migration 012's `reserve_household_storage`
 * invariant (`used + reserved + incoming <= quota`, plus object count cap for `_scan-tmp`).
 */
export function evaluateStorageReservation(params: {
  scope: "vault" | "scan_tmp";
  usedBytes: number;
  reservedBytes: number;
  incomingBytes: number;
  quotaBytes: number;
  usedObjects?: number;
  reservedObjects?: number;
  incomingObjects?: number;
  maxObjects?: number;
}): {
  allowed: boolean;
  reason:
    | "OK"
    | "VAULT_QUOTA_EXCEEDED"
    | "SCAN_TMP_BYTES_LIMIT"
    | "SCAN_TMP_COUNT_LIMIT";
} {
  const incomingBytes = Math.max(1, Math.round(params.incomingBytes));
  if (params.scope === "scan_tmp") {
    const usedObj = params.usedObjects ?? 0;
    const resObj = params.reservedObjects ?? 0;
    const incObj = Math.max(1, Math.round(params.incomingObjects ?? 1));
    const maxObj = params.maxObjects ?? SCAN_TMP_MAX_OBJECTS;
    if (usedObj + resObj + incObj > maxObj) {
      return { allowed: false, reason: "SCAN_TMP_COUNT_LIMIT" };
    }
    if (params.usedBytes + params.reservedBytes + incomingBytes > params.quotaBytes) {
      return { allowed: false, reason: "SCAN_TMP_BYTES_LIMIT" };
    }
    return { allowed: true, reason: "OK" };
  }

  if (params.usedBytes + params.reservedBytes + incomingBytes > params.quotaBytes) {
    return { allowed: false, reason: "VAULT_QUOTA_EXCEEDED" };
  }
  return { allowed: true, reason: "OK" };
}

/**
 * Atomically consumes daily AI scan units across ALL THREE tiers:
 * 1. Global operator daily budget (`GLOBAL_DAILY_AI_SCANS_LIMIT`, default 500/day)
 * 2. Per-user daily limit (`USER_DAILY_AI_SCANS_LIMIT`, default 20/day — survives vault delete/recreate)
 * 3. Per-household daily limit (`HOUSEHOLD_DAILY_AI_SCANS_LIMIT`, default 20/day)
 *
 * Uses Migration 012's `consume_ai_scan_quota_v2` RPC, with graceful zero-downtime
 * fallback to Migration 006's `consume_household_ai_scan` ONLY if 012 has not been
 * applied yet (`42883`).
 */
export async function consumeHouseholdAiScanQuota(
  householdId: string,
  client?: SupabaseClient | null,
  options?: ConsumeAiQuotaOptions
): Promise<AiQuotaCheckResult> {
  const householdLimit = getDailyAiScanLimit();
  const userLimit = getUserDailyAiScanLimit();
  const globalLimit = getGlobalDailyAiScanLimit();
  const costUnits = Math.max(1, Math.min(Math.floor(options?.costUnits ?? 1), 10));
  const memberEmail = options?.memberEmail?.trim().toLowerCase() ?? "";
  const usageDate = getIsraelUsageDateIso();
  // Prefer service_role client because `consume_ai_scan_quota_v2` is restricted
  // strictly to `service_role` in Migration 012 (blocking PostgREST JWT abuse).
  const serviceDb = createSupabaseServiceRoleClient();
  const v2Db = serviceDb ?? client;
  const fallbackDb = client ?? serviceDb;

  if (!v2Db) {
    return {
      allowed: true,
      scope: "ok",
      used: 0,
      limit: householdLimit,
      remaining: householdLimit,
    };
  }

  try {
    const v2Res = await v2Db.rpc("consume_ai_scan_quota_v2", {
      p_household_id: householdId,
      p_member_email: memberEmail,
      p_household_limit: householdLimit,
      p_user_limit: userLimit,
      p_global_limit: globalLimit,
      p_cost_units: costUnits,
      p_usage_date: usageDate,
    });

    if (!v2Res.error) {
      const row = (Array.isArray(v2Res.data) ? v2Res.data[0] : v2Res.data) as {
        allowed?: boolean;
        blocked_scope?: string;
        used_count?: number;
        limit_value?: number;
      } | null;

      const allowed = Boolean(row?.allowed);
      const scopeRaw = row?.blocked_scope;
      const scope: AiQuotaBlockScope =
        scopeRaw === "global" ||
        scopeRaw === "user" ||
        scopeRaw === "household"
          ? scopeRaw
          : allowed
            ? "ok"
            : "household";
      const used = Number(row?.used_count) || 0;
      const effectiveLimit = Number(row?.limit_value) || householdLimit;
      const remaining = Math.max(0, effectiveLimit - used);

      if (!allowed) {
        return {
          allowed: false,
          scope,
          used,
          limit: effectiveLimit,
          remaining: 0,
          errorHebrew: formatAiQuotaErrorHebrew(scope, effectiveLimit),
        };
      }

      return {
        allowed: true,
        scope: "ok",
        used,
        limit: effectiveLimit,
        remaining,
      };
    }

    // Only fall back to Migration 006 if `consume_ai_scan_quota_v2` doesn't exist yet
    const isMissingV2 =
      v2Res.error.code === "42883" ||
      v2Res.error.message?.toLowerCase().includes("could not find the function");

    if (!isMissingV2) {
      console.error("[quotas] consume_ai_scan_quota_v2 error:", v2Res.error.message);
      return {
        allowed: false,
        scope: "household",
        used: householdLimit,
        limit: householdLimit,
        remaining: 0,
        errorHebrew: "בדיקת מכסת הסריקות היומית נכשלה זמנית. נסה שוב בעוד רגע.",
      };
    }

    console.warn(
      "[quotas] Migration 012 (consume_ai_scan_quota_v2) not applied yet; falling back to Migration 006 household-only quota."
    );

    if (!fallbackDb) {
      return {
        allowed: true,
        scope: "ok",
        used: 0,
        limit: householdLimit,
        remaining: householdLimit,
      };
    }

    const { data, error } = await fallbackDb.rpc("consume_household_ai_scan", {
      p_household_id: householdId,
      p_daily_limit: householdLimit,
      p_usage_date: usageDate,
    });

    if (error) {
      if (
        error.code === "42883" ||
        error.message?.toLowerCase().includes("could not find the function")
      ) {
        return {
          allowed: true,
          scope: "ok",
          used: 0,
          limit: householdLimit,
          remaining: householdLimit,
        };
      }
      console.error("[quotas] consume_household_ai_scan error:", error.message);
      return {
        allowed: false,
        scope: "household",
        used: householdLimit,
        limit: householdLimit,
        remaining: 0,
        errorHebrew: "בדיקת מכסת הסריקות היומית נכשלה זמנית. נסה שוב בעוד רגע.",
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    const allowed = Boolean((row as { allowed?: boolean } | null)?.allowed);
    const used = Number((row as { used_count?: number } | null)?.used_count) || 0;
    const effectiveLimit =
      Number((row as { limit_value?: number } | null)?.limit_value) ||
      householdLimit;
    const remaining = Math.max(0, effectiveLimit - used);

    if (!allowed) {
      return {
        allowed: false,
        scope: "household",
        used,
        limit: effectiveLimit,
        remaining: 0,
        errorHebrew: formatAiQuotaErrorHebrew("household", effectiveLimit),
      };
    }

    return {
      allowed: true,
      scope: "ok",
      used,
      limit: effectiveLimit,
      remaining,
    };
  } catch (err) {
    console.error("[quotas] Failed checking AI quota:", err);
    return {
      allowed: false,
      scope: "household",
      used: householdLimit,
      limit: householdLimit,
      remaining: 0,
      errorHebrew: "בדיקת מכסת הסריקות היומית נכשלה זמנית. נסה שוב בעוד רגע.",
    };
  }
}

/**
 * Checks whether adding `incomingBytes` stays within the household's private
 * Storage quota (`households.storage_quota_bytes`, default 250 MB).
 */
export async function checkHouseholdStorageQuota(
  householdId: string,
  incomingBytes: number,
  client: SupabaseClient
): Promise<StorageQuotaCheckResult> {
  const defaultQuota = getDefaultStorageQuotaBytes();
  const safeIncoming = Math.max(0, Math.round(incomingBytes));

  try {
    // Try fast RPC first; fall back to direct household-scoped query if 006 not applied
    const rpcRes = await client.rpc("get_household_storage_usage", {
      p_household_id: householdId,
    });

    let usedBytes = 0;
    let quotaBytes = defaultQuota;

    if (!rpcRes.error && rpcRes.data) {
      const row = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data;
      usedBytes = Number((row as { used_bytes?: number } | null)?.used_bytes) || 0;
      quotaBytes =
        Number((row as { quota_bytes?: number } | null)?.quota_bytes) ||
        defaultQuota;
    } else {
      const [attRes, houseRes] = await Promise.all([
        client
          .from("item_attachments")
          .select("file_size_bytes")
          .eq("household_id", householdId),
        client
          .from("households")
          .select("storage_quota_bytes")
          .eq("id", householdId)
          .maybeSingle(),
      ]);

      usedBytes = (attRes.data ?? []).reduce(
        (sum, row) => sum + (Number(row.file_size_bytes) || 0),
        0
      );
      quotaBytes =
        Number(houseRes.data?.storage_quota_bytes) || defaultQuota;
    }

    if (usedBytes + safeIncoming > quotaBytes) {
      return {
        allowed: false,
        usedBytes,
        quotaBytes,
        errorHebrew: `חריגה מנפח האחסון של הכספת (${formatBytesMb(usedBytes)} מתוך ${formatBytesMb(quotaBytes)}). ניתן למחוק קבצים ישנים מפריטים שמומשו כדי לפנות מקום.`,
      };
    }

    return { allowed: true, usedBytes, quotaBytes };
  } catch (err) {
    console.warn("[quotas] Storage quota check failed:", err);
    return {
      allowed: false,
      usedBytes: 0,
      quotaBytes: defaultQuota,
      errorHebrew: "בדיקת מכסת האחסון נכשלה זמנית. נסה שוב בעוד רגע.",
    };
  }
}

export async function getHouseholdUsageSnapshot(
  householdId: string,
  client: SupabaseClient
): Promise<{
  aiUsedToday: number;
  aiDailyLimit: number;
  storageUsedBytes: number;
  storageQuotaBytes: number;
}> {
  const aiDailyLimit = getDailyAiScanLimit();
  const usageDate = getIsraelUsageDateIso();

  const [storageRes, aiRes] = await Promise.all([
    checkHouseholdStorageQuota(householdId, 0, client),
    client
      .from("household_daily_usage")
      .select("ai_scans_count")
      .eq("household_id", householdId)
      .eq("usage_date", usageDate)
      .maybeSingle(),
  ]);

  return {
    aiUsedToday: Number(aiRes.data?.ai_scans_count) || 0,
    aiDailyLimit,
    storageUsedBytes: storageRes.usedBytes,
    storageQuotaBytes: storageRes.quotaBytes,
  };
}
