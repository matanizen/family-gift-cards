"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CalendarPlus,
  CheckCircle2,
  Clock,
  FileText,
  Gift,
  Loader2,
  Mail,
  ReceiptText,
  X,
} from "lucide-react";
import { PushNotificationsCard } from "@/components/PushNotificationsCard";
import {
  buildSafeIcsFileName,
  downloadIcsFile,
  generateBatchExpiringIcs,
  generateVaultItemIcs,
} from "@/lib/ics-calendar";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import {
  formatHebrewDate,
  formatMoney,
  getDaysUntilExpiry,
  isBalanceItem,
  type VaultItem,
} from "@/types/vault";

interface ExpiryRemindersModalProps {
  items: VaultItem[];
  todayIso: string | null;
  isLiveMode: boolean;
  isAdmin: boolean;
  householdId?: string;
  onClose: () => void;
  onSelectItem: (itemId: string) => void;
  onNotify: (message: string) => void;
}

interface ExpiryRow {
  item: VaultItem;
  daysLeft: number;
}

export function ExpiryRemindersModal({
  items,
  todayIso,
  isLiveMode,
  isAdmin,
  householdId,
  onClose,
  onSelectItem,
  onNotify,
}: ExpiryRemindersModalProps) {
  const [sendingTest, setSendingTest] = useState(false);
  const [emailStatus, setEmailStatus] = useState<{
    kind: "success" | "info";
    text: string;
  } | null>(null);

  useBodyScrollLock(true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const { expired, soon30, upcoming90, allFutureExpiring } = useMemo(() => {
    const expiredList: ExpiryRow[] = [];
    const soonList: ExpiryRow[] = [];
    const upcomingList: ExpiryRow[] = [];
    const futureItems: VaultItem[] = [];

    for (const item of items) {
      if (item.status !== "active" || !item.expiresAt) continue;
      const days = getDaysUntilExpiry(item.expiresAt, todayIso);
      if (days === null) continue;

      if (days < 0) {
        expiredList.push({ item, daysLeft: days });
      } else {
        futureItems.push(item);
        if (days <= 30) {
          soonList.push({ item, daysLeft: days });
        } else if (days <= 90) {
          upcomingList.push({ item, daysLeft: days });
        }
      }
    }

    expiredList.sort((a, b) => a.daysLeft - b.daysLeft);
    soonList.sort((a, b) => a.daysLeft - b.daysLeft);
    upcomingList.sort((a, b) => a.daysLeft - b.daysLeft);

    return {
      expired: expiredList,
      soon30: soonList,
      upcoming90: upcomingList,
      allFutureExpiring: futureItems,
    };
  }, [items, todayIso]);

  const handleExportSingle = (item: VaultItem) => {
    const ics = generateVaultItemIcs(item);
    if (!ics) return;
    downloadIcsFile(
      ics,
      buildSafeIcsFileName(`${item.merchantOrIssuer}-${item.expiresAt}`)
    );
    onNotify("קובץ תזכורת ליומן הורד (תזכורות 14 ו-3 ימים לפני)");
  };

  const handleExportAll = () => {
    const ics = generateBatchExpiringIcs(allFutureExpiring);
    if (!ics) {
      onNotify("אין פריטים פעילים עם תאריך תפוגה עתידי לייצוא");
      return;
    }
    downloadIcsFile(ics, "family-vault-expirations.ics");
    onNotify(
      `יוצאו ${allFutureExpiring.length} תזכורות תפוגה לקובץ יומן (.ics)`
    );
  };

  const handleSendTestEmail = async () => {
    if (sendingTest) return;
    setSendingTest(true);
    setEmailStatus(null);
    try {
      const res = await fetch("/api/cron/expiry-reminders", {
        method: "POST",
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        sentTo?: string;
        itemCount?: number;
        error?: string;
      };
      if (!res.ok || !payload.ok) {
        setEmailStatus({
          kind: "info",
          text:
            payload.error ?? "לא ניתן לשלוח מייל בדיקה כרגע.",
        });
        return;
      }
      setEmailStatus({
        kind: "success",
        text: `מייל בדיקה נשלח ל-${payload.sentTo} (${payload.itemCount} פריטים).`,
      });
    } catch {
      setEmailStatus({
        kind: "info",
        text: "שגיאת תקשורת בזמן שליחת מייל הבדיקה.",
      });
    } finally {
      setSendingTest(false);
    }
  };

  const renderRow = (
    { item, daysLeft }: ExpiryRow,
    tone: "danger" | "warning" | "neutral"
  ) => {
    const badgeLabel =
      daysLeft < 0
        ? `פג לפני ${Math.abs(daysLeft)} ימים`
        : daysLeft === 0
          ? "פג היום!"
          : daysLeft === 1
            ? "פג מחר!"
            : `בעוד ${daysLeft} ימים`;

    const badgeClasses =
      tone === "danger"
        ? "bg-danger-soft text-danger"
        : tone === "warning"
          ? "bg-warning-soft text-warning"
          : "bg-brand-soft text-brand";

    return (
      <li
        key={item.id}
        className="flex items-center justify-between gap-2.5 rounded-[22px] border border-hairline/80 bg-card/75 p-3 backdrop-blur-sm transition-colors hover:border-border-strong"
      >
        <button
          type="button"
          onClick={() => {
            onClose();
            onSelectItem(item.id);
          }}
          className="flex min-w-0 flex-1 items-start gap-2.5 text-right"
        >
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-subtle/85 text-brand">
            {item.itemType === "gift_card" && <Gift className="h-4 w-4" />}
            {item.itemType === "store_credit" && (
              <ReceiptText className="h-4 w-4" />
            )}
            {item.itemType === "document" && <FileText className="h-4 w-4" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-ink">
              {item.title}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-muted">
              <span>{item.merchantOrIssuer}</span>
              {item.expiresAt && (
                <span>· {formatHebrewDate(item.expiresAt)}</span>
              )}
              {isBalanceItem(item) && (
                <span className="font-semibold text-brand tabular-nums">
                  ·{" "}
                  {formatMoney(
                    item.metadata.remainingBalance,
                    item.metadata.currency
                  )}
                </span>
              )}
            </div>
            <span
              className={`mt-1.5 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${badgeClasses}`}
            >
              <Clock className="h-3 w-3" />
              {badgeLabel}
            </span>
          </div>
        </button>

        {daysLeft >= 0 && (
          <button
            type="button"
            onClick={() => handleExportSingle(item)}
            aria-label={`הוסף תזכורת ליומן עבור ${item.title}`}
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-hairline bg-card/90 px-3 text-xs font-semibold text-brand transition-colors hover:border-brand hover:bg-brand hover:text-white"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">ליומן</span>
          </button>
        )}
      </li>
    );
  };

  const hasAny =
    expired.length > 0 || soon30.length > 0 || upcoming90.length > 0;

  return (
    <div
      id="expiry-reminders-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="expiry-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-black/45 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="liquid-sheet animate-sheet-up pb-safe flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[32px] sm:rounded-[32px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Header */}
        <div className="shrink-0">
          <div className="flex justify-center pt-2.5 sm:hidden">
            <div className="h-1 w-10 rounded-full bg-ink-muted/30" />
          </div>
          <div className="flex items-center justify-between gap-3 border-b border-hairline/80 px-5 py-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gold-soft text-gold">
                <Bell className="h-5 w-5" />
              </div>
              <div>
                <h2
                  id="expiry-modal-title"
                  className="text-base font-bold tracking-tight text-ink"
                >
                  תזכורות ותאריכי תפוגה
                </h2>
                <p className="text-xs text-ink-muted">
                  מעקב אוטומטי והוספה ליומן האייפון
                </p>
              </div>
            </div>
            <button
              id="close-expiry-modal"
              type="button"
              onClick={onClose}
              aria-label="סגור"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-subtle/90 text-ink-secondary hover:bg-hairline hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y px-5 py-5">
          {/* Native App Push Notifications Card (iPhone Home Screen PWA & Desktop) */}
          <PushNotificationsCard
            isLiveMode={isLiveMode}
            householdId={householdId}
            onNotify={onNotify}
          />

          {/* Batch Apple/Google Calendar Export Banner */}
          {allFutureExpiring.length > 0 && (
            <div className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-brand">
                    סנכרון ליומן האייפון / Google Calendar
                  </div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-ink-secondary">
                    מוריד קובץ יומן (.ics) עם התראות מובנות 14 ימים ו-3 ימים
                    לפני כל תפוגה.
                  </p>
                </div>
                <button
                  id="export-all-calendar-button"
                  type="button"
                  onClick={handleExportAll}
                  className="liquid-brand-btn inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold"
                >
                  <CalendarPlus className="h-4 w-4" />
                  <span>ייצא הכל ({allFutureExpiring.length})</span>
                </button>
              </div>
            </div>
          )}

          {hasAny ? (
            <div className="space-y-5">
              {expired.length > 0 && (
                <section aria-label="פריטים שפג תוקפם">
                  <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-danger">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>פג תוקף — דורש בדיקה ({expired.length})</span>
                  </h3>
                  <ul className="space-y-2">
                    {expired.map((row) => renderRow(row, "danger"))}
                  </ul>
                </section>
              )}

              {soon30.length > 0 && (
                <section aria-label="פג תוקף ב-30 הימים הקרובים">
                  <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-warning">
                    <Clock className="h-3.5 w-3.5" />
                    <span>פג תוקף ב-30 הימים הקרובים ({soon30.length})</span>
                  </h3>
                  <ul className="space-y-2">
                    {soon30.map((row) => renderRow(row, "warning"))}
                  </ul>
                </section>
              )}

              {upcoming90.length > 0 && (
                <section aria-label="תפוגות קרובות בטווח 31 עד 90 ימים">
                  <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-ink-secondary">
                    <Bell className="h-3.5 w-3.5 text-brand" />
                    <span>תפוגות קרובות (31–90 ימים) ({upcoming90.length})</span>
                  </h3>
                  <ul className="space-y-2">
                    {upcoming90.map((row) => renderRow(row, "neutral"))}
                  </ul>
                </section>
              )}
            </div>
          ) : (
            <div className="rounded-[22px] border border-dashed border-hairline bg-card/55 px-5 py-8 text-center">
              <CheckCircle2 className="mx-auto h-8 w-8 text-success" />
              <p className="mt-2.5 text-sm font-semibold text-ink">
                הכל רגוע!
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                אין פריטים פעילים שפג תוקפם ב-90 הימים הקרובים.
              </p>
            </div>
          )}

          {/* Automated Daily Email Reminders Info / Admin Test */}
          <div className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
            <div className="flex items-start gap-2.5">
              <Mail className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-ink">
                  התראות מייל אוטומטיות למשפחה
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
                  המערכת בודקת מדי בוקר ושולחת מייל מרוכז לכל חברי המשפחה 30, 7
                  ו-1 ימים לפני תפוגת שובר או פוליסה (דורש הגדרת Resend ב-Vercel).
                </p>

                {isLiveMode && isAdmin && (
                  <div className="mt-3">
                    <button
                      id="send-test-email-button"
                      type="button"
                      disabled={sendingTest}
                      onClick={handleSendTestEmail}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-hairline bg-card/90 px-3.5 text-xs font-semibold text-ink-secondary transition-colors hover:border-brand hover:text-brand disabled:opacity-50"
                    >
                      {sendingTest ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Mail className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {sendingTest ? "שולח..." : "שלח מייל בדיקה אליי"}
                      </span>
                    </button>
                  </div>
                )}

                {emailStatus && (
                  <p
                    role="status"
                    className={`mt-2 text-[11px] font-medium ${
                      emailStatus.kind === "success"
                        ? "text-success"
                        : "text-ink-secondary"
                    }`}
                  >
                    {emailStatus.text}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
