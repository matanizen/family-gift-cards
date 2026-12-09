import { createHash, timingSafeEqual } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { getAuthorizedFamilyMember } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { mapDbRowToVaultItem, type VaultItemDbRow } from "@/lib/vault-repository";
import {
  getVapidConfig,
  sendPushToSubscriptions,
  type StoredPushSubscription,
} from "@/lib/web-push";
import {
  formatHebrewDate,
  formatMoney,
  getDaysUntilExpiry,
  isBalanceItem,
  type VaultItem,
} from "@/types/vault";

const MILESTONE_DAYS = new Set([30, 7, 1]);
const APP_URL =
  process.env.NEXT_PUBLIC_APP_URL?.trim() ||
  "https://family-gift-cards.vercel.app";

function isValidCronAuthorization(
  authHeader: string,
  expectedSecret: string
): boolean {
  const expected = `Bearer ${expectedSecret}`;
  const actualHash = createHash("sha256").update(authHeader).digest();
  const expectedHash = createHash("sha256").update(expected).digest();
  return timingSafeEqual(actualHash, expectedHash);
}

function addDaysToIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function getIsraelTodayIso(): string {
  // Format current date in Asia/Jerusalem timezone as YYYY-MM-DD
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildDigestHtml(
  items: { item: VaultItem; daysLeft: number }[],
  isTest: boolean,
  householdName = "הכספת המשפחתית",
  isE2ee = false
): string {
  const rows = items
    .map(({ item, daysLeft }) => {
      const badgeText =
        daysLeft <= 0
          ? "פג תוקף"
          : daysLeft === 1
            ? "פג תוקף מחר!"
            : `בעוד ${daysLeft} ימים`;
      const badgeColor = daysLeft <= 7 ? "#b42318" : "#b45309";
      const badgeBg = daysLeft <= 7 ? "#fdeceb" : "#fef3e2";
      const displayTitle = isE2ee ? "פריט מוצפן בכספת" : item.title;
      const displayMeta = isE2ee
        ? `תפוגה: ${item.expiresAt ? formatHebrewDate(item.expiresAt) : ""}`
        : `${item.merchantOrIssuer} · תפוגה: ${
            item.expiresAt ? formatHebrewDate(item.expiresAt) : ""
          }`;
      const balanceHtml =
        !isE2ee && isBalanceItem(item)
          ? `<div style="margin-top:4px;font-weight:700;color:#007aff;">יתרה זמינה: ${escapeHtml(
              formatMoney(item.metadata.remainingBalance, item.metadata.currency)
            )}</div>`
          : "";

      return `
        <tr>
          <td style="padding:14px 16px;border-bottom:1px solid #e6edf5;">
            <div style="font-size:15px;font-weight:700;color:#0c1726;">${escapeHtml(displayTitle)}</div>
            <div style="font-size:12px;color:#475b74;margin-top:2px;">${escapeHtml(displayMeta)}</div>
            ${balanceHtml}
          </td>
          <td style="padding:14px 16px;border-bottom:1px solid #e6edf5;text-align:left;vertical-align:top;white-space:nowrap;">
            <span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;background:${badgeBg};color:${badgeColor};">
              ${badgeText}
            </span>
          </td>
        </tr>
      `;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:24px;background:#edf2f8;font-family:Arial,Helvetica,sans-serif;color:#0c1726;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #dce6f2;border-radius:24px;overflow:hidden;">
    <div style="background:linear-gradient(142deg,#2196ff 0%,#0077f5 50%,#004ec7 100%);padding:22px 24px;color:#ffffff;">
      <div style="font-size:12px;opacity:0.88;">${escapeHtml(householdName)}${isTest ? " · מייל בדיקה" : ""}</div>
      <div style="font-size:20px;font-weight:700;margin-top:4px;">תזכורת תפוגה לשוברים ומסמכים</div>
    </div>
    <div style="padding:20px 24px 8px;font-size:14px;color:#475b74;line-height:1.6;">
      ${
        items.length === 1
          ? "יש פריט אחד בכספת שמתקרב לתאריך התפוגה שלו:"
          : `יש ${items.length} פריטים בכספת שמתקרבים לתאריך התפוגה שלהם:`
      }
    </div>
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
      ${rows}
    </table>
    <div style="padding:22px 24px;text-align:center;">
      <a href="${APP_URL}" style="display:inline-block;background:#007aff;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 26px;border-radius:999px;">
        פתח את הכספת המשפחתית
      </a>
    </div>
  </div>
</body>
</html>`;
}

async function sendResendEmail(params: {
  apiKey: string;
  from: string;
  to: string[];
  subject: string;
  html: string;
}): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: params.from,
      to: params.to,
      subject: params.subject,
      html: params.html,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.error("[expiry-reminders] Resend API error:", res.status, errText);
    return { ok: false, error: `Resend HTTP ${res.status}` };
  }
  return { ok: true };
}

function buildPushSummary(
  items: { item: VaultItem; daysLeft: number }[],
  householdName = "הכספת המשפחתית",
  isE2ee = false
): { title: string; body: string } {
  if (isE2ee) {
    const when =
      items[0].daysLeft === 1 ? "מחר" : `בעוד ${items[0].daysLeft} ימים`;
    return {
      title: `${householdName} · תזכורת תפוגה`,
      body:
        items.length === 1
          ? `פריט מוצפן בכספת פג תוקף ${when}. פתח את הכספת לצפייה מאובטחת.`
          : `${items.length} פריטים מוצפנים בכספת מתקרבים לתפוגה (הקרוב ${when}).`,
    };
  }

  if (items.length === 1) {
    const { item, daysLeft } = items[0];
    const when = daysLeft === 1 ? "מחר" : `בעוד ${daysLeft} ימים`;
    const balancePart = isBalanceItem(item)
      ? ` (${formatMoney(item.metadata.remainingBalance, item.metadata.currency)})`
      : "";
    return {
      title: `תזכורת תפוגה — ${item.merchantOrIssuer}`,
      body: `${item.title}${balancePart} פג תוקף ${when}. לחץ לצפייה בכספת.`,
    };
  }

  const first = items[0];
  const whenFirst =
    first.daysLeft === 1 ? "מחר" : `בעוד ${first.daysLeft} ימים`;
  return {
    title: `${householdName} · ${items.length} תזכורות תפוגה`,
    body: `${first.item.title} (${whenFirst}) ועוד ${items.length - 1} פריטים מתקרבים לתפוגה.`,
  };
}

/**
 * GET /api/cron/expiry-reminders
 *
 * Triggered daily by Vercel Cron (`0 6 * * *` = 08:00/09:00 Israel time).
 * Groups expiring items strictly by `household_id` so every family receives
 * ONLY its own native Web Push alerts and optional Hebrew email digests.
 */
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization") ?? "";
  if (!cronSecret || !isValidCronAuthorization(authHeader, cronSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const resendKey = process.env.RESEND_API_KEY?.trim();
  const hasPush = Boolean(getVapidConfig());
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();

  if (!serviceRoleKey || !supabaseUrl || (!hasPush && !resendKey)) {
    return NextResponse.json({
      ok: true,
      skipped: true,
      reason:
        "Configure SUPABASE_SERVICE_ROLE_KEY plus either VAPID keys (push) or RESEND_API_KEY (email).",
    });
  }

const ORPHAN_TEMP_MAX_AGE_MS = 60 * 60 * 1000; // 1 hour

/**
 * Removes orphaned staged scan files (`{householdId}/_scan-tmp/*` and legacy
 * `_scan-tmp/*`) older than 1 hour so aborted PDF/image scans never accumulate
 * inside the private Storage bucket.
 */
async function cleanupOrphanedScanTempFiles(
  supabase: SupabaseClient
): Promise<number> {
  const cutoffMs = Date.now() - ORPHAN_TEMP_MAX_AGE_MS;
  const foldersToCheck: string[] = ["_scan-tmp"];

  try {
    const { data: households } = await supabase
      .from("households")
      .select("id")
      .limit(1000);
    for (const h of (households ?? []) as Array<{ id: string }>) {
      if (h.id) foldersToCheck.push(`${h.id}/_scan-tmp`);
    }
  } catch {
    // Still clean legacy root folder if households query fails
  }

  let totalRemoved = 0;
  for (const folder of foldersToCheck) {
    try {
      const { data: files, error } = await supabase.storage
        .from("vault-files")
        .list(folder, { limit: 100 });
      if (error || !files || files.length === 0) continue;

      const stalePaths: string[] = [];
      for (const file of files) {
        if (!file.name || file.name === ".emptyFolderPlaceholder") continue;
        const createdIso = file.created_at ?? file.updated_at;
        const createdMs = createdIso ? Date.parse(createdIso) : 0;
        if (createdMs > 0 && createdMs < cutoffMs) {
          stalePaths.push(`${folder}/${file.name}`);
        }
      }

      if (stalePaths.length > 0) {
        const { error: rmErr } = await supabase.storage
          .from("vault-files")
          .remove(stalePaths);
        if (!rmErr) {
          totalRemoved += stalePaths.length;
        }
      }
    } catch {
      // Best-effort cleanup per household folder
    }
  }

  return totalRemoved;
}

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Always clean up orphaned `_scan-tmp` staged scans regardless of expiring items
  const cleanedTempFilesPromise = cleanupOrphanedScanTempFiles(supabase);

  const todayIso = getIsraelTodayIso();
  const maxDateIso = addDaysToIso(todayIso, 31);

  const { data: rawItems, error: itemsError } = await supabase
    .from("vault_items")
    .select(
      "id, household_id, item_type, title, merchant_or_issuer, status, expires_at, notes, tags, metadata, created_by_name, created_at"
    )
    .eq("status", "active")
    .gte("expires_at", todayIso)
    .lte("expires_at", maxDateIso);

  if (itemsError) {
    console.error("[expiry-reminders] Supabase items query error:", itemsError);
    return NextResponse.json(
      { error: "Failed to query expiring items" },
      { status: 500 }
    );
  }

  // Group milestone-matching items strictly by household_id
  const dueByHousehold = new Map<
    string,
    { item: VaultItem; daysLeft: number }[]
  >();

  for (const row of rawItems ?? []) {
    const typedRow = row as unknown as VaultItemDbRow;
    const householdId = typedRow.household_id;
    if (!householdId) continue;
    const item = mapDbRowToVaultItem(typedRow);
    const daysLeft = getDaysUntilExpiry(item.expiresAt, todayIso);
    if (daysLeft === null || !MILESTONE_DAYS.has(daysLeft)) continue;

    const bucket = dueByHousehold.get(householdId) ?? [];
    bucket.push({ item, daysLeft });
    dueByHousehold.set(householdId, bucket);
  }

  if (dueByHousehold.size === 0) {
    const cleanedTempFiles = await cleanedTempFilesPromise;
    return NextResponse.json({
      ok: true,
      householdsNotified: 0,
      matchedItems: 0,
      pushSent: 0,
      emailSent: 0,
      cleanedTempFiles,
    });
  }

  const householdIds = Array.from(dueByHousehold.keys());
  const [householdsRes, membersRes, subsRes] = await Promise.all([
    supabase
      .from("households")
      .select("id, name, encryption_mode")
      .in("id", householdIds),
    resendKey || hasPush
      ? supabase
          .from("family_members")
          .select("household_id, email")
          .in("household_id", householdIds)
      : Promise.resolve({ data: [], error: null }),
    hasPush
      ? supabase
          .from("push_subscriptions")
          .select("household_id, member_email, endpoint, p256dh, auth")
          .in("household_id", householdIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const householdMetaById = new Map<
    string,
    { name: string; isE2ee: boolean }
  >();
  for (const h of householdsRes.data ?? []) {
    householdMetaById.set(h.id as string, {
      name: (h.name as string)?.trim() || "הכספת המשפחתית",
      isE2ee: h.encryption_mode === "e2ee",
    });
  }

  const emailsByHousehold = new Map<string, string[]>();
  const activeMemberEmailsByHousehold = new Map<string, Set<string>>();
  for (const m of membersRes.data ?? []) {
    const hid = m.household_id as string;
    const email = String(m.email ?? "").trim();
    if (!hid || !email) continue;
    const list = emailsByHousehold.get(hid) ?? [];
    list.push(email);
    emailsByHousehold.set(hid, list);

    const activeSet = activeMemberEmailsByHousehold.get(hid) ?? new Set<string>();
    activeSet.add(email.toLowerCase());
    activeMemberEmailsByHousehold.set(hid, activeSet);
  }

  const subsByHousehold = new Map<string, StoredPushSubscription[]>();
  for (const s of subsRes.data ?? []) {
    const hid = s.household_id as string;
    const subEmail = String(
      (s as { member_email?: string | null }).member_email ?? ""
    )
      .trim()
      .toLowerCase();
    if (!hid) continue;
    const activeSet = activeMemberEmailsByHousehold.get(hid);
    // Defense-in-depth: never send Push alerts to a member removed from the household
    if (subEmail && (!activeSet || !activeSet.has(subEmail))) {
      continue;
    }
    const list = subsByHousehold.get(hid) ?? [];
    list.push({
      endpoint: s.endpoint as string,
      p256dh: s.p256dh as string,
      auth: s.auth as string,
    });
    subsByHousehold.set(hid, list);
  }

  const from =
    process.env.REMINDER_FROM_EMAIL?.trim() ||
    "הכספת המשפחתית <onboarding@resend.dev>";

  let totalMatched = 0;
  let totalPushSent = 0;
  let totalEmailSent = 0;
  const expiredEndpoints: string[] = [];

  for (const [householdId, dueItems] of dueByHousehold.entries()) {
    dueItems.sort((a, b) => a.daysLeft - b.daysLeft);
    totalMatched += dueItems.length;

    const meta = householdMetaById.get(householdId) ?? {
      name: "הכספת המשפחתית",
      isE2ee: false,
    };

    const [pushCount, emailCount] = await Promise.all([
      (async (): Promise<number> => {
        const subs = subsByHousehold.get(householdId) ?? [];
        if (!hasPush || subs.length === 0) return 0;
        const pushMessage = buildPushSummary(dueItems, meta.name, meta.isE2ee);
        const pushResult = await sendPushToSubscriptions(subs, {
          title: pushMessage.title,
          body: pushMessage.body,
          url: "/",
          tag: `family-vault-expiry-${householdId}-${todayIso}`,
        });
        expiredEndpoints.push(...pushResult.expiredEndpoints);
        return pushResult.sentCount;
      })(),
      (async (): Promise<number> => {
        const recipients = emailsByHousehold.get(householdId) ?? [];
        if (!resendKey || recipients.length === 0) return 0;

        const subject = meta.isE2ee
          ? `תזכורת תפוגה — ${meta.name}`
          : dueItems.length === 1
            ? `תזכורת תפוגה: ${dueItems[0].item.title}`
            : `תזכורת תפוגה: ${dueItems.length} פריטים ב-${meta.name}`;

        const sent = await sendResendEmail({
          apiKey: resendKey,
          from,
          to: recipients,
          subject,
          html: buildDigestHtml(dueItems, false, meta.name, meta.isE2ee),
        });
        return sent.ok ? recipients.length : 0;
      })(),
    ]);

    totalPushSent += pushCount;
    totalEmailSent += emailCount;
  }

  if (expiredEndpoints.length > 0) {
    await supabase
      .from("push_subscriptions")
      .delete()
      .in("endpoint", expiredEndpoints);
  }

  const cleanedTempFiles = await cleanedTempFilesPromise;

  return NextResponse.json({
    ok: true,
    householdsNotified: dueByHousehold.size,
    matchedItems: totalMatched,
    pushSent: totalPushSent,
    emailSent: totalEmailSent,
    cleanedTempFiles,
  });
}

/**
 * POST /api/cron/expiry-reminders
 *
 * Admin-only manual test trigger: sends a digest email of items expiring in the
 * next 30 days strictly for the signed-in admin's active household.
 */
export async function POST() {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized" || auth.member.role !== "admin") {
    return NextResponse.json(
      { error: "רק מנהל משפחה יכול לשלוח מייל בדיקה." },
      { status: 403 }
    );
  }

  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (!resendKey) {
    return NextResponse.json(
      {
        error:
          "תזכורות מייל אוטומטיות עדיין לא הופעלו. כדי להפעיל, הוסף RESEND_API_KEY, CRON_SECRET ו-SUPABASE_SERVICE_ROLE_KEY ב-Vercel.",
      },
      { status: 503 }
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("vault_items")
    .select(
      "id, household_id, item_type, title, merchant_or_issuer, status, expires_at, notes, tags, metadata, created_by_name, created_at"
    )
    .eq("household_id", auth.member.householdId)
    .eq("status", "active")
    .not("expires_at", "is", null);

  if (error) {
    return NextResponse.json(
      { error: "טעינת הפריטים לשליחת בדיקה נכשלה." },
      { status: 500 }
    );
  }

  const todayIso = getIsraelTodayIso();
  const upcoming = (data ?? [])
    .map((row) => mapDbRowToVaultItem(row as unknown as VaultItemDbRow))
    .map((item) => ({
      item,
      daysLeft: getDaysUntilExpiry(item.expiresAt, todayIso),
    }))
    .filter(
      (entry): entry is { item: VaultItem; daysLeft: number } =>
        entry.daysLeft !== null && entry.daysLeft >= 0 && entry.daysLeft <= 30
    )
    .sort((a, b) => a.daysLeft - b.daysLeft);

  if (upcoming.length === 0) {
    return NextResponse.json(
      { error: "אין כרגע פריטים שפג תוקפם ב-30 הימים הקרובים לשליחת בדיקה." },
      { status: 422 }
    );
  }

  const from =
    process.env.REMINDER_FROM_EMAIL?.trim() ||
    "הכספת המשפחתית <onboarding@resend.dev>";

  const isE2ee = auth.member.encryptionMode === "e2ee";
  const sent = await sendResendEmail({
    apiKey: resendKey,
    from,
    to: [auth.member.email],
    subject: `בדיקת תזכורת תפוגה — ${upcoming.length} פריטים ב-${auth.member.householdName}`,
    html: buildDigestHtml(upcoming, true, auth.member.householdName, isE2ee),
  });

  if (!sent.ok) {
    return NextResponse.json(
      { error: "שליחת מייל הבדיקה דרך Resend נכשלה. בדוק את המפתח והכתובת." },
      { status: 502 }
    );
  }

  return NextResponse.json({
    ok: true,
    sentTo: auth.member.email,
    itemCount: upcoming.length,
  });
}
