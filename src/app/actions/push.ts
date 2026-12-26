"use server";

import { z } from "zod";
import {
  HOUSEHOLD_MISMATCH_ERROR,
  getAuthorizedFamilyMember,
  isExpectedHouseholdMatch,
} from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { SERVICE_UNAVAILABLE_MESSAGE } from "@/lib/service-unavailable";
import {
  getVapidConfig,
  sendPushToSubscriptions,
  type StoredPushSubscription,
} from "@/lib/web-push";

const pushSubscriptionSchema = z.object({
  endpoint: z
    .string()
    .trim()
    .url("כתובת התראה לא תקינה.")
    .refine((v) => v.startsWith("https://"), "כתובת Push חייבת להיות HTTPS."),
  keys: z.object({
    p256dh: z.string().trim().min(10).max(300),
    auth: z.string().trim().min(10).max(200),
  }),
  userAgent: z.string().trim().max(300).optional(),
  expectedHouseholdId: z.string().uuid().optional(),
});

/**
 * Checks whether a browser Push endpoint is actively registered in DB for the
 * CURRENT household (preventing multi-household accounts from showing a false
 * "פעיל" badge when only another household is subscribed on this device).
 */
export async function getPushSubscriptionStatusAction(
  endpoint: string,
  expectedHouseholdId?: string
): Promise<{ subscribed?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { subscribed: false };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }
  if (!endpoint || !endpoint.startsWith("https://")) {
    return { subscribed: false };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("push_subscriptions")
    .select("endpoint")
    .eq("household_id", auth.member.householdId)
    .eq("member_email", auth.member.email)
    .eq("endpoint", endpoint)
    .maybeSingle();

  if (error) {
    console.error("[getPushSubscriptionStatusAction] Query failed:", error);
    return { subscribed: false };
  }

  return { subscribed: Boolean(data?.endpoint) };
}

export async function subscribePushAction(input: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent?: string;
  expectedHouseholdId?: string;
}): Promise<{ ok?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "יש להתחבר כחבר משפחה מורשה כדי להפעיל התראות." };
  }

  const parsed = pushSubscriptionSchema.safeParse(input);
  if (!parsed.success) {
    return { error: "פרטי ההתראה מהמכשיר אינם תקינים." };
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
  const { error } = await supabase.from("push_subscriptions").upsert(
    {
      household_id: auth.member.householdId,
      member_email: auth.member.email,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      user_agent: parsed.data.userAgent ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "household_id,endpoint" }
  );

  if (error) {
    console.error("[subscribePushAction] Upsert failed:", error);
    if (error.message?.toLowerCase().includes("push_subscriptions")) {
      console.error(
        "[subscribePushAction] Migration 003_push_subscriptions.sql is missing."
      );
      return { error: SERVICE_UNAVAILABLE_MESSAGE };
    }
    return { error: "שמירת ההתראה נכשלה. נסה שוב." };
  }

  return { ok: true };
}

export async function unsubscribePushAction(
  endpoint: string,
  expectedHouseholdId?: string
): Promise<{ ok?: boolean; remainingHouseholdCount?: number; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבצע פעולה זו." };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  if (!endpoint || !endpoint.startsWith("https://")) {
    return { error: "כתובת התראה לא תקינה." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("push_subscriptions")
    .delete()
    .eq("household_id", auth.member.householdId)
    .eq("endpoint", endpoint)
    .eq("member_email", auth.member.email);

  if (error) {
    console.error("[unsubscribePushAction] Delete failed:", error);
    return { error: "כיבוי ההתראות נכשל." };
  }

  // Check if any OTHER households for this user still use this browser endpoint
  const { count } = await supabase
    .from("push_subscriptions")
    .select("endpoint", { count: "exact", head: true })
    .eq("endpoint", endpoint)
    .eq("member_email", auth.member.email);

  return { ok: true, remainingHouseholdCount: count ?? 0 };
}

export async function sendTestPushAction(
  endpoint?: string,
  expectedHouseholdId?: string
): Promise<{ ok?: boolean; sentCount?: number; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לשלוח התראת בדיקה." };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  if (!getVapidConfig()) {
    console.error(
      "[sendTestPushAction] VAPID keys are not configured (NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY)."
    );
    return { error: SERVICE_UNAVAILABLE_MESSAGE };
  }

  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("push_subscriptions")
    .select("endpoint, p256dh, auth")
    .eq("household_id", auth.member.householdId)
    .eq("member_email", auth.member.email);

  if (endpoint) {
    query = query.eq("endpoint", endpoint);
  }

  const { data, error } = await query;
  if (error) {
    console.error("[sendTestPushAction] Query failed:", error);
    return { error: "טעינת ההרשמה להתראות נכשלה." };
  }

  const subs = (data ?? []) as StoredPushSubscription[];
  if (subs.length === 0) {
    return { error: "לא נמצא מכשיר רשום להתראות. הפעל התראות ונסה שוב." };
  }

  const result = await sendPushToSubscriptions(subs, {
    title: auth.member.householdName || "הכספת המשפחתית",
    body: "ההתראות פועלות. תקבל תזכורת לפני פג תוקף של שוברים ומסמכים.",
    url: "/",
    tag: "family-vault-test",
  });

  if (result.expiredEndpoints.length > 0) {
    await supabase
      .from("push_subscriptions")
      .delete()
      .eq("household_id", auth.member.householdId)
      .in("endpoint", result.expiredEndpoints);
  }

  if (result.sentCount === 0) {
    return {
      error:
        "שליחת ההתראה למכשיר נכשלה. נסה לכבות ולהפעיל מחדש את ההתראות במכשיר.",
    };
  }

  return { ok: true, sentCount: result.sentCount };
}
