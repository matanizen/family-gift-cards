"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CalendarPlus,
  CheckCircle2,
  Clock,
  FileText,
  Gift,
  Mail,
  ReceiptText,
} from "lucide-react";
import { PushNotificationsCard } from "@/components/PushNotificationsCard";
import { GlassButton, ModalSheet } from "@/components/ui";
import {
  buildSafeIcsFileName,
  downloadIcsFile,
  generateBatchExpiringIcs,
  generateVaultItemIcs,
} from "@/lib/ics-calendar";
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
          ? "פג היום"
          : daysLeft === 1
            ? "פג מחר"
            : `בעוד ${daysLeft} ימים`;

    const badgeClasses =
      tone === "danger"
        ? "bg-danger-soft text-danger"
        : tone === "warning"
          ? "bg-warning-soft text-warning"
          : "bg-brand-soft text-brand-text";

    return (
      <li
        key={item.id}
        className="flex items-center justify-between gap-2.5 py-3 first:pt-1 last:pb-1"
      >
        <button
          type="button"
          onClick={() => {
            onClose();
            onSelectItem(item.id);
          }}
          className="flex min-w-0 flex-1 items-start gap-2.5 text-right"
        >
          <div className="mt-0.5 flex h-9 w-6 shrink-0 items-center justify-center text-brand-text">
            {item.itemType === "gift_card" && <Gift className="h-4 w-4" />}
            {item.itemType === "store_credit" && (
              <ReceiptText className="h-4 w-4" />
            )}
            {item.itemType === "document" && <FileText className="h-4 w-4" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-subhead type-title text-ink">
              {item.title}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-footnote type-body text-ink-muted">
              <span>{item.merchantOrIssuer}</span>
              {item.expiresAt && (
                <span>· {formatHebrewDate(item.expiresAt)}</span>
              )}
              {isBalanceItem(item) && (
                <span className="font-semibold text-brand-text tabular-nums">
                  ·{" "}
                  {formatMoney(
                    item.metadata.remainingBalance,
                    item.metadata.currency
                  )}
                </span>
              )}
            </div>
            <span
              className={`mt-1.5 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-caption font-semibold ${badgeClasses}`}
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
            className="inline-flex h-11 shrink-0 items-center gap-1 rounded-full border border-hairline px-3 text-xs type-action text-brand-text transition-colors duration-fast ease-house hover:border-brand hover:bg-brand-solid hover:text-white"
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
    <ModalSheet
      open
      onClose={onClose}
      dialogId="expiry-reminders-modal"
      titleId="expiry-modal-title"
      closeButtonId="close-expiry-modal"
      title="תזכורות ותאריכי תפוגה"
      subtitle="התראות למכשיר, ליומן ולמייל לפני תפוגה"
      icon={<Bell className="h-5 w-5" />}
      iconTone="brand"
      maxWidth="lg"
      sheetClassName="max-h-[90dvh]"
      bodyClassName="space-y-3"
      snapPoints={[0.55, 1]}
    >
      {/* Native App Push Notifications Card (iPhone Home Screen PWA & Desktop) */}
      <PushNotificationsCard
        isLiveMode={isLiveMode}
        householdId={householdId}
        onNotify={onNotify}
      />

      {/* Batch Apple/Google Calendar Export Banner */}
      {allFutureExpiring.length > 0 && (
        <section
          aria-label="סנכרון ליומן"
          className="rounded-card bg-card-solid p-4"
        >
          <div className="flex items-center gap-1.5">
            <CalendarPlus className="h-4 w-4 shrink-0 text-brand-text" />
            <h3 className="text-subhead type-title text-ink">
              סנכרון ליומן האייפון / Google Calendar
            </h3>
          </div>
          <p className="mt-1 text-footnote type-body leading-relaxed text-ink-secondary">
            מוריד קובץ יומן (.ics) עם התראות מובנות 14 ימים ו-3 ימים לפני כל
            תפוגה.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <GlassButton
              id="export-all-calendar-button"
              variant="brand"
              size="sm"
              className="px-4"
              icon={<CalendarPlus className="h-4 w-4" />}
              onClick={handleExportAll}
            >
              <span>ייצא הכל ({allFutureExpiring.length})</span>
            </GlassButton>
          </div>
        </section>
      )}

      {hasAny ? (
        <section
          aria-label="תאריכי תפוגה"
          className="space-y-4 rounded-card bg-card-solid p-4"
        >
          {expired.length > 0 && (
            <section aria-label="פריטים שפג תוקפם">
              <h3 className="mb-1 flex items-center gap-1.5 text-xs type-title text-danger">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>פג תוקף — דורש בדיקה ({expired.length})</span>
              </h3>
              <ul className="divide-y divide-hairline">
                {expired.map((row) => renderRow(row, "danger"))}
              </ul>
            </section>
          )}

          {soon30.length > 0 && (
            <section aria-label="פג תוקף ב-30 הימים הקרובים">
              <h3 className="mb-1 flex items-center gap-1.5 text-xs type-title text-warning">
                <Clock className="h-3.5 w-3.5" />
                <span>פג תוקף ב-30 הימים הקרובים ({soon30.length})</span>
              </h3>
              <ul className="divide-y divide-hairline">
                {soon30.map((row) => renderRow(row, "warning"))}
              </ul>
            </section>
          )}

          {upcoming90.length > 0 && (
            <section aria-label="תפוגות קרובות בטווח 31 עד 90 ימים">
              <h3 className="mb-1 flex items-center gap-1.5 text-xs type-title text-ink-secondary">
                <Bell className="h-3.5 w-3.5 text-brand-text" />
                <span>תפוגות קרובות (31–90 ימים) ({upcoming90.length})</span>
              </h3>
              <ul className="divide-y divide-hairline">
                {upcoming90.map((row) => renderRow(row, "neutral"))}
              </ul>
            </section>
          )}
        </section>
      ) : (
        <section
          aria-label="תאריכי תפוגה"
          className="rounded-card bg-card-solid p-4"
        >
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
            <h3 className="text-subhead type-title text-ink">
              אין תפוגות קרובות
            </h3>
          </div>
          <p className="mt-1 text-footnote type-body leading-relaxed text-ink-secondary">
            אין פריטים פעילים שפג תוקפם ב-90 הימים הקרובים.
          </p>
        </section>
      )}

      {/* Automated Daily Email Reminders Info / Admin Test */}
      <section
        aria-label="התראות מייל"
        className="rounded-card bg-card-solid p-4"
      >
        <div className="flex items-center gap-1.5">
          <Mail className="h-4 w-4 shrink-0 text-brand-text" />
          <h3 className="text-subhead type-title text-ink">
            התראות מייל אוטומטיות למשפחה
          </h3>
        </div>
        <p className="mt-1 text-footnote type-body leading-relaxed text-ink-secondary">
          מדי בוקר נשלח מייל מרוכז לכל חברי המשפחה 30, 7 ו-1 ימים לפני
          תפוגת שובר או פוליסה.
        </p>

        {isLiveMode && isAdmin && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <GlassButton
              id="send-test-email-button"
              variant="glass"
              size="sm"
              loading={sendingTest}
              icon={<Mail className="h-3.5 w-3.5" />}
              onClick={handleSendTestEmail}
            >
              <span>{sendingTest ? "שולח..." : "שלח מייל בדיקה אליי"}</span>
            </GlassButton>
          </div>
        )}

        {emailStatus && (
          <p
            role="status"
            className={`mt-2 text-caption font-medium ${
              emailStatus.kind === "success"
                ? "text-success"
                : "text-ink-secondary"
            }`}
          >
            {emailStatus.text}
          </p>
        )}
      </section>
    </ModalSheet>
  );
}
