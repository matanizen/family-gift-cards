import { createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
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
  isTest: boolean
): string {
  const rows = items
    .map(({ item, daysLeft }) => {
      const badgeText =
        daysLeft <= 0
          ? "פג תוקף"
          : daysLeft === 1
            ? "פג תוקף מחר!"
            : `בעוד ${daysLeft} ימים`;
      const badgeColor =
        daysLeft <= 7 ? "#b42318" : "#b45309";
      const badgeBg =
        daysLeft <= 7 ? "#fdeceb" : "#fef3e2";
      const balanceHtml = isBalanceItem(item)
        ? `<div style="margin-top:4px;font-weight:700;color:#0f4c4c;">יתרה זמינה: ${escapeHtml(
            formatMoney(item.metadata.remainingBalance, item.metadata.currency)
          )}</div>`
        : "";

      return `
        <tr>
          <td style="padding:14px 16px;border-bottom:1px solid #e6e1d6;">
            <div style="font-size:15px;font-weight:700;color:#142222;">${escapeHtml(item.title)}</div>
            <div style="font-size:12px;color:#536463;margin-top:2px;">${escapeHtml(item.merchantOrIssuer)} · תפוגה: ${escapeHtml(
              item.expiresAt ? formatHebrewDate(item.expiresAt) : ""
            )}</div>
            ${balanceHtml}
          </td>
          <td style="padding:14px 16px;border-bottom:1px solid #e6e1d6;text-align:left;vertical-align:top;white-space:nowrap;">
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
<body style="margin:0;padding:24px;background:#f7f6f2;font-family:Arial,Helvetica,sans-serif;color:#142222;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e6e1d6;border-radius:20px;overflow:hidden;">
    <div style="background:#0f4c4c;padding:22px 24px;color:#ffffff;">
      <div style="font-size:12px;opacity:0.8;">הכספת המשפחתית${isTest ? " · מייל בדיקה" : ""}</div>
      <div style="font-size:20px;font-weight:700;margin-top:4px;">תזכורת תפוגה לשוברים ומסמכים</div>
    </div>
    <div style="padding:20px 24px 8px;font-size:14px;color:#536463;line-height:1.6;">
      ${
        items.length === 1
          ? "יש פריט אחד בכספת המשפחתית שמתקרב לתאריך התפוגה שלו:"
          : `יש ${items.length} פריטים בכספת המשפחתית שמתקרבים לתאריך התפוגה שלהם:`
      }
    </div>
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
      ${rows}
    </table>
    <div style="padding:22px 24px;text-align:center;">
      <a href="${APP_URL}" style="display:inline-block;background:#0f4c4c;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:12px;">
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
  items: { item: VaultItem; daysLeft: number }[]
): { title: string; body: string } {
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
    title: `הכספת המשפחתית · ${items.length} תזכורות תפוגה`,
    body: `${first.item.title} (${whenFirst}) ועוד ${items.length - 1} פריטים מתקרבים לתפוגה.`,
  };
}

/**
 * GET /api/cron/expiry-reminders
 *
 * Triggered daily by Vercel Cron (`0 6 * * *` = 08:00/09:00 Israel time).
 * Delivers native Web Push app notifications (iPhone/Android/Desktop) AND
 * optional RTL Hebrew email digests when active items hit 30, 7, or 1 days left.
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

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const todayIso = getIsraelTodayIso();
  const maxDateIso = addDaysToIso(todayIso, 31);

  const [itemsRes, membersRes, subsRes] = await Promise.all([
    supabase
      .from("vault_items")
      .select(
        "id, item_type, title, merchant_or_issuer, status, expires_at, notes, tags, metadata, created_by_name, created_at"
      )
      .eq("status", "active")
      .gte("expires_at", todayIso)
      .lte("expires_at", maxDateIso),
    resendKey
      ? supabase.from("family_members").select("email")
      : Promise.resolve({ data: [], error: null }),
    hasPush
      ? supabase.from("push_subscriptions").select("endpoint, p256dh, auth")
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (itemsRes.error) {
    console.error("[expiry-reminders] Supabase items query error:", itemsRes.error);
    return NextResponse.json(
      { error: "Failed to query expiring items" },
      { status: 500 }
    );
  }

  const dueItems = (itemsRes.data ?? [])
    .map((row) => mapDbRowToVaultItem(row as unknown as VaultItemDbRow))
    .map((item) => ({
      item,
      daysLeft: getDaysUntilExpiry(item.expiresAt, todayIso),
    }))
    .filter(
      (entry): entry is { item: VaultItem; daysLeft: number } =>
        entry.daysLeft !== null && MILESTONE_DAYS.has(entry.daysLeft)
    )
    .sort((a, b) => a.daysLeft - b.daysLeft);

  if (dueItems.length === 0) {
    return NextResponse.json({
      ok: true,
      matchedItems: 0,
      pushSent: 0,
      emailSent: 0,
    });
  }

  // Deliver Native Push Notifications & optional RTL Email Digest concurrently
  const [pushSent, emailSent] = await Promise.all([
    (async (): Promise<number> => {
      if (!hasPush || subsRes.error || !subsRes.data || subsRes.data.length === 0) {
        return 0;
      }
      const pushMessage = buildPushSummary(dueItems);
      const pushResult = await sendPushToSubscriptions(
        subsRes.data as StoredPushSubscription[],
        {
          title: pushMessage.title,
          body: pushMessage.body,
          url: "/",
          tag: `family-vault-expiry-${todayIso}`,
        }
      );

      if (pushResult.expiredEndpoints.length > 0) {
        await supabase
          .from("push_subscriptions")
          .delete()
          .in("endpoint", pushResult.expiredEndpoints);
      }

      return pushResult.sentCount;
    })(),
    (async (): Promise<number> => {
      if (!resendKey || membersRes.error) return 0;
      const recipients = (membersRes.data ?? [])
        .map((m) => String(m.email ?? "").trim())
        .filter(Boolean);
      if (recipients.length === 0) return 0;

      const from =
        process.env.REMINDER_FROM_EMAIL?.trim() ||
        "הכספת המשפחתית <onboarding@resend.dev>";
      const subject =
        dueItems.length === 1
          ? `תזכורת תפוגה: ${dueItems[0].item.title}`
          : `תזכורת תפוגה: ${dueItems.length} פריטים בכספת המשפחתית`;

      const sent = await sendResendEmail({
        apiKey: resendKey,
        from,
        to: recipients,
        subject,
        html: buildDigestHtml(dueItems, false),
      });
      return sent.ok ? recipients.length : 0;
    })(),
  ]);

  return NextResponse.json({
    ok: true,
    matchedItems: dueItems.length,
    pushSent,
    emailSent,
  });
}

/**
 * POST /api/cron/expiry-reminders
 *
 * Admin-only manual test trigger: sends a digest email of items expiring in the
 * next 30 days to the signed-in admin's email address.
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
      "id, item_type, title, merchant_or_issuer, status, expires_at, notes, tags, metadata, created_by_name, created_at"
    )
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

  const sent = await sendResendEmail({
    apiKey: resendKey,
    from,
    to: [auth.member.email],
    subject: `בדיקת תזכורת תפוגה — ${upcoming.length} פריטים בכספת המשפחתית`,
    html: buildDigestHtml(upcoming, true),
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
