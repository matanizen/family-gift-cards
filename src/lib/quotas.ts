import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";

export const DEFAULT_DAILY_AI_SCANS_LIMIT = 20;
export const DEFAULT_STORAGE_QUOTA_BYTES = 250 * 1024 * 1024; // 250 MB

export function getDailyAiScanLimit(): number {
  const raw = process.env.HOUSEHOLD_DAILY_AI_SCANS_LIMIT?.trim();
  if (!raw) return DEFAULT_DAILY_AI_SCANS_LIMIT;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return DEFAULT_DAILY_AI_SCANS_LIMIT;
  }
  return Math.min(parsed, 10_000);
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

export interface AiQuotaCheckResult {
  allowed: boolean;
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

/**
 * Atomically consumes 1 daily AI scan from the household's quota using
 * Migration 006's `consume_household_ai_scan` RPC.
 *
 * Gracefully degrades (fails open with warning) if Migration 006 hasn't been
 * executed yet so live deployments never suffer downtime during rollout.
 */
export async function consumeHouseholdAiScanQuota(
  householdId: string,
  client?: SupabaseClient | null
): Promise<AiQuotaCheckResult> {
  const limit = getDailyAiScanLimit();
  const usageDate = getIsraelUsageDateIso();
  const db = client ?? createSupabaseServiceRoleClient();

  if (!db) {
    return { allowed: true, used: 0, limit, remaining: limit };
  }

  try {
    const { data, error } = await db.rpc("consume_household_ai_scan", {
      p_household_id: householdId,
      p_daily_limit: limit,
      p_usage_date: usageDate,
    });

    if (error) {
      // Zero-downtime fallback ONLY if migration 006 hasn't been applied yet
      if (
        error.code === "42883" ||
        error.message?.toLowerCase().includes("could not find the function")
      ) {
        return { allowed: true, used: 0, limit, remaining: limit };
      }
      console.error("[quotas] consume_household_ai_scan error:", error.message);
      return {
        allowed: false,
        used: limit,
        limit,
        remaining: 0,
        errorHebrew: "בדיקת מכסת הסריקות היומית נכשלה זמנית. נסה שוב בעוד רגע.",
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    const allowed = Boolean((row as { allowed?: boolean } | null)?.allowed);
    const used = Number((row as { used_count?: number } | null)?.used_count) || 0;
    const effectiveLimit =
      Number((row as { limit_value?: number } | null)?.limit_value) || limit;
    const remaining = Math.max(0, effectiveLimit - used);

    if (!allowed) {
      return {
        allowed: false,
        used,
        limit: effectiveLimit,
        remaining: 0,
        errorHebrew: `הכספת הגיעה למכסת הסריקות היומית (${effectiveLimit} סריקות מתמונה ביום). אפשר להמשיך להזין פרטים ידנית, והמכסה תתאפס בחצות.`,
      };
    }

    return { allowed: true, used, limit: effectiveLimit, remaining };
  } catch (err) {
    console.error("[quotas] Failed checking AI quota:", err);
    return {
      allowed: false,
      used: limit,
      limit,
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
    return { allowed: true, usedBytes: 0, quotaBytes: defaultQuota };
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
