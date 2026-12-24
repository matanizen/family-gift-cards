"use server";

import { z } from "zod";
import {
  HOUSEHOLD_MISMATCH_ERROR,
  getAuthorizedFamilyMember,
  isExpectedHouseholdMatch,
} from "@/lib/auth";
import {
  SCAN_TMP_MAX_BYTES,
  SCAN_TMP_MAX_OBJECTS,
  checkHouseholdStorageQuota,
  formatBytesMb,
} from "@/lib/quotas";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const reserveSchema = z.object({
  expectedHouseholdId: z.string().uuid().optional(),
  totalBytes: z.number().int().positive().max(350 * 1024 * 1024),
  fileCount: z.number().int().min(1).max(20),
  scope: z.enum(["vault", "scan_tmp"]).default("vault"),
});

const releaseSchema = z.object({
  expectedHouseholdId: z.string().uuid().optional(),
  reservationId: z.string().uuid(),
});

/**
 * Atomically reserves household Storage capacity (`used + reserved + incoming <= quota`)
 * before the browser uploads files directly to Supabase Storage, closing parallel
 * upload overshoot races and bounding `_scan-tmp` staging volume & object counts.
 */
export async function reserveStorageUploadAction(input: {
  expectedHouseholdId?: string;
  totalBytes: number;
  fileCount: number;
  scope?: "vault" | "scan_tmp";
}): Promise<{ reservationId?: string; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status === "unconfigured") {
    return {};
  }
  if (auth.status !== "authorized") {
    return { error: "יש להתחבר כדי להעלות קבצים לכספת." };
  }

  const parsed = reserveSchema.safeParse({
    ...input,
    scope: input.scope ?? "vault",
  });
  if (!parsed.success) {
    return { error: "נתוני העלאת הקבצים אינם תקינים." };
  }

  if (
    !isExpectedHouseholdMatch(
      auth.member.householdId,
      parsed.data.expectedHouseholdId
    )
  ) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("reserve_household_storage", {
    p_household_id: auth.member.householdId,
    p_bytes: parsed.data.totalBytes,
    p_object_count: parsed.data.fileCount,
    p_scope: parsed.data.scope,
  });

  if (error) {
    // Graceful pre-Migration 012 fallback so rollout never breaks uploads
    if (
      error.code === "42883" ||
      error.message?.toLowerCase().includes("could not find the function")
    ) {
      console.warn(
        "[reserveStorageUploadAction] Migration 012 (reserve_household_storage) not applied yet; falling back to non-atomic quota check."
      );
      if (parsed.data.scope === "scan_tmp") {
        if (
          parsed.data.fileCount > SCAN_TMP_MAX_OBJECTS ||
          parsed.data.totalBytes > SCAN_TMP_MAX_BYTES
        ) {
          return {
            error: `חריגה ממגבלת קבצי הסריקה הזמניים (עד ${SCAN_TMP_MAX_OBJECTS} קבצים ועד ${formatBytesMb(SCAN_TMP_MAX_BYTES)}).`,
          };
        }
        return {};
      }
      const check = await checkHouseholdStorageQuota(
        auth.member.householdId,
        parsed.data.totalBytes,
        supabase
      );
      if (!check.allowed) {
        return { error: check.errorHebrew };
      }
      return {};
    }

    console.error("[reserveStorageUploadAction] RPC failed:", error.message);
    return { error: "בדיקת מכסת האחסון נכשלה זמנית. נסה שוב בעוד רגע." };
  }

  const row = (Array.isArray(data) ? data[0] : data) as {
    allowed?: boolean;
    reservation_id?: string | null;
    used_bytes?: number | string;
    quota_bytes?: number | string;
    used_objects?: number;
    max_objects?: number;
    reason?: string;
  } | null;

  if (!row?.allowed) {
    const usedBytes = Number(row?.used_bytes) || 0;
    const quotaBytes = Number(row?.quota_bytes) || SCAN_TMP_MAX_BYTES;
    if (row?.reason === "MEMBER_RESERVATION_LIMIT") {
      return {
        error: "יש כבר יותר מדי העלאות פעילות במקביל מחשבונך. המתן רגע לסיומן ונסה שוב.",
      };
    }
    if (row?.reason === "SCAN_TMP_COUNT_LIMIT") {
      return {
        error: `יותר מדי סריקות במקביל (עד ${row.max_objects ?? SCAN_TMP_MAX_OBJECTS} קבצים זמניים). המתן רגע ונסה שוב.`,
      };
    }
    if (row?.reason === "SCAN_TMP_BYTES_LIMIT") {
      return {
        error: `חריגה ממכסת הסריקות הזמניות (${formatBytesMb(usedBytes)} מתוך ${formatBytesMb(quotaBytes)}). המתן לסיום סריקה פעילה ונסה שוב.`,
      };
    }
    return {
      error: `חריגה מנפח האחסון של הכספת (${formatBytesMb(usedBytes)} מתוך ${formatBytesMb(quotaBytes)}). ניתן למחוק קבצים ישנים מפריטים שמומשו כדי לפנות מקום.`,
    };
  }

  return { reservationId: row.reservation_id ?? undefined };
}

/**
 * Releases a short-lived Storage reservation after direct uploads finish or fail.
 * Never throws so a transient auth/network hiccup can never mask a completed upload
 * (reservations also auto-expire after 15 minutes as a backstop).
 */
export async function releaseStorageUploadAction(input: {
  expectedHouseholdId?: string;
  reservationId?: string;
}): Promise<void> {
  if (!input.reservationId) return;
  try {
    const parsed = releaseSchema.safeParse(input);
    if (!parsed.success) return;

    const auth = await getAuthorizedFamilyMember();
    if (auth.status !== "authorized") return;
    if (
      !isExpectedHouseholdMatch(
        auth.member.householdId,
        parsed.data.expectedHouseholdId
      )
    ) {
      return;
    }

    const supabase = await createSupabaseServerClient();
    await supabase.rpc("release_household_storage_reservation", {
      p_reservation_id: parsed.data.reservationId,
    });
  } catch {
    // Best-effort release; reservations also self-expire after 15 minutes
  }
}
