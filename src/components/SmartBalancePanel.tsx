"use client";

import { useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  History,
  Loader2,
  Minus,
  SlidersHorizontal,
  Sparkles,
  WifiOff,
  X,
} from "lucide-react";
import { GlassButton, onTabListKeyDown } from "@/components/ui";
import {
  parseBalanceTextLocally,
  type BalanceSyncSuggestion,
} from "@/lib/balance-sync";
import { prepareImageForScan } from "@/lib/image-resize";
import {
  CURRENCY_SYMBOLS,
  MAX_MONETARY_AMOUNT,
  formatHebrewDateTime,
  formatHebrewNumber,
  formatMoney,
  isSafeHttpUrl,
  type BalanceHistoryActionType,
  type BalanceVaultItem,
} from "@/types/vault";

type BalanceTab = "deduct" | "set" | "ai";

interface SmartBalancePanelProps {
  item: BalanceVaultItem;
  isUsed: boolean;
  isBusy: boolean;
  isOffline?: boolean;
  onBusyChange: (busy: boolean) => void;
  onDeductBalance: (
    id: string,
    amountSpent: number,
    note?: string
  ) => Promise<{ error?: string } | void>;
  onSetBalance: (
    id: string,
    newBalance: number,
    options?: { note?: string; source?: "set" | "ai_sync" }
  ) => Promise<{ error?: string } | void>;
  onNotify: (message: string) => void;
}

const HISTORY_LABELS: Record<BalanceHistoryActionType, string> = {
  deduct: "רכישה / ניכוי",
  set: "עדכון יתרה",
  ai_sync: "סריקה מתמונה",
  mark_used: "סומן כנוצל",
  reactivate: "הוחזר לפעיל",
};

export function SmartBalancePanel({
  item,
  isUsed,
  isBusy,
  isOffline = false,
  onBusyChange,
  onDeductBalance,
  onSetBalance,
  onNotify,
}: SmartBalancePanelProps) {
  const aiFileInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<BalanceTab>(
    isUsed ? "set" : "deduct"
  );
  // Derived tab prevents needing to unmount SmartBalancePanel when status flips active <-> used
  const effectiveTab: BalanceTab =
    isUsed && activeTab === "deduct" ? "set" : activeTab;

  // Deduct tab state
  const [spendInput, setSpendInput] = useState("");
  const [deductError, setDeductError] = useState<string | null>(null);
  const [isSubmittingDeduct, setIsSubmittingDeduct] = useState(false);

  // Direct Set Balance tab state
  const [setInput, setSetInput] = useState("");
  const [setNote, setSetNote] = useState("");
  const [setError, setSetError] = useState<string | null>(null);
  const [isSubmittingSet, setIsSubmittingSet] = useState(false);

  // AI SMS / Screenshot Sync tab state
  const [aiText, setAiText] = useState("");
  const [aiFile, setAiFile] = useState<File | null>(null);
  const [aiAnalyzing, setAiAnalyzing] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSuggestion, setAiSuggestion] =
    useState<BalanceSyncSuggestion | null>(null);
  const [aiApplying, setAiApplying] = useState(false);

  // History timeline accordion
  const history = item.metadata.balanceHistory ?? [];
  const [historyOpen, setHistoryOpen] = useState(history.length <= 3);

  const { remainingBalance, originalAmount, currency } = item.metadata;
  const symbol = CURRENCY_SYMBOLS[currency];
  const progressPct =
    originalAmount > 0
      ? Math.min(100, Math.round((remainingBalance / originalAmount) * 100))
      : 0;

  const redeemWebsiteUrl =
    item.itemType === "gift_card" && isSafeHttpUrl(item.metadata.redeemUrl)
      ? item.metadata.redeemUrl
      : null;

  const cardCode = item.metadata.cardCode;
  const anyLocalBusy =
    isSubmittingDeduct || isSubmittingSet || aiAnalyzing || aiApplying;

  const handleOneTapCheckBalance = () => {
    if (!redeemWebsiteUrl) return;
    // Open synchronously inside the user gesture so iOS Safari never blocks the new tab
    window.open(redeemWebsiteUrl, "_blank", "noopener,noreferrer");
    if (cardCode && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(cardCode)
        .then(() => {
          onNotify(`הקוד הועתק — פותח את אתר ${item.merchantOrIssuer}`);
        })
        .catch(() => {
          onNotify(`פותח את אתר ${item.merchantOrIssuer}`);
        });
    } else {
      onNotify(`פותח את אתר ${item.merchantOrIssuer}`);
    }
  };

  const handleDeductSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy || anyLocalBusy) return;
    const amount = Number(spendInput);
    if (
      !spendInput.trim() ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > MAX_MONETARY_AMOUNT
    ) {
      setDeductError("יש להזין סכום חיובי לניכוי.");
      return;
    }
    if (amount > remainingBalance + 0.001) {
      setDeductError(
        `הסכום גבוה מהיתרה הזמינה (${formatMoney(remainingBalance, currency)}).`
      );
      return;
    }

    setDeductError(null);
    setIsSubmittingDeduct(true);
    onBusyChange(true);
    try {
      const res = await onDeductBalance(item.id, amount);
      if (res && res.error) {
        setDeductError(res.error);
      } else {
        setSpendInput("");
      }
    } catch {
      setDeductError("שגיאת תקשורת בעדכון היתרה. נסה שוב.");
    } finally {
      setIsSubmittingDeduct(false);
      onBusyChange(false);
    }
  };

  const handleSetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy || anyLocalBusy) return;
    const nextBalance = Number(setInput);
    if (
      !setInput.trim() ||
      !Number.isFinite(nextBalance) ||
      nextBalance < 0 ||
      nextBalance > MAX_MONETARY_AMOUNT
    ) {
      setSetError("יש להזין יתרה תקינה (0 ומעלה).");
      return;
    }

    setSetError(null);
    setIsSubmittingSet(true);
    onBusyChange(true);
    try {
      const res = await onSetBalance(item.id, nextBalance, {
        note: setNote.trim() || "עדכון יתרה ידני",
        source: "set",
      });
      if (res && res.error) {
        setSetError(res.error);
      } else {
        setSetInput("");
        setSetNote("");
      }
    } catch {
      setSetError("שגיאת תקשורת בעדכון היתרה. נסה שוב.");
    } finally {
      setIsSubmittingSet(false);
      onBusyChange(false);
    }
  };

  const handleAiFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const selected = e.target.files?.[0];
    e.target.value = "";
    if (!selected) return;
    setAiError(null);
    setAiSuggestion(null);
    try {
      const { file } = await prepareImageForScan(selected, {
        createPreview: false,
      });
      setAiFile(file);
    } catch {
      setAiFile(selected);
    }
  };

  const handleAiAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (aiAnalyzing || isBusy) return;
    if (!aiText.trim() && !aiFile) {
      setAiError("הדבק הודעת SMS/וואטסאפ או צרף צילום מסך של היתרה.");
      return;
    }

    setAiError(null);
    setAiSuggestion(null);
    setAiAnalyzing(true);
    onBusyChange(true);
    try {
      const body = new FormData();
      if (aiText.trim()) body.set("text", aiText.trim());
      if (aiFile) body.set("image", aiFile);
      body.set("currentBalance", String(remainingBalance));
      body.set("currency", currency);
      body.set("merchant", item.merchantOrIssuer);

      const response = await fetch("/api/balance-sync", {
        method: "POST",
        body,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        suggestion?: BalanceSyncSuggestion;
        error?: string;
      };

      if (!response.ok || !payload.suggestion) {
        // Offline / proxy fallback for text-only SMS snippets
        if (aiText.trim() && !aiFile) {
          const localFallback = parseBalanceTextLocally(
            aiText.trim(),
            remainingBalance,
            currency
          );
          if (localFallback) {
            setAiSuggestion(localFallback);
            return;
          }
        }
        setAiError(
          payload.error ??
            "לא הצלחנו לזהות יתרה. נסה לעדכן ישירות בלשונית עדכון יתרה."
        );
        return;
      }

      setAiSuggestion(payload.suggestion);
    } catch {
      if (aiText.trim() && !aiFile) {
        const localFallback = parseBalanceTextLocally(
          aiText.trim(),
          remainingBalance,
          currency
        );
        if (localFallback) {
          setAiSuggestion(localFallback);
          return;
        }
      }
      setAiError("שגיאת תקשורת בזמן הניתוח. נסה שוב.");
    } finally {
      setAiAnalyzing(false);
      onBusyChange(false);
    }
  };

  const handleApplyAiSuggestion = async () => {
    if (!aiSuggestion || aiApplying || isBusy) return;
    setAiApplying(true);
    onBusyChange(true);
    try {
      const res = await onSetBalance(item.id, aiSuggestion.suggestedNewBalance, {
        note: aiSuggestion.note ?? "סריקה מתמונה",
        source: "ai_sync",
      });
      if (res && res.error) {
        setAiError(res.error);
      } else {
        setAiSuggestion(null);
        setAiText("");
        setAiFile(null);
        setHistoryOpen(true);
      }
    } finally {
      setAiApplying(false);
      onBusyChange(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Main Balance Summary + Interactive Modes */}
      <div className="rounded-card border border-hairline/80 bg-card-solid shadow-card p-3.5 sm:p-4">
        <div className="flex items-baseline justify-between gap-2">
          <div>
            <span className="text-xs font-medium text-ink-muted">
              יתרה זמינה
            </span>
            {item.metadata.lastBalanceCheckAt && (
              <div
                id="balance-last-updated-meta"
                className="mt-0.5 flex items-center gap-1 text-caption text-ink-muted"
              >
                <Clock className="h-3 w-3 shrink-0" />
                <span>
                  עודכן:{" "}
                  {formatHebrewDateTime(item.metadata.lastBalanceCheckAt)}
                  {history[0]?.actorName ? ` · ${history[0].actorName}` : ""}
                </span>
              </div>
            )}
          </div>
          <span className="text-xs text-ink-muted tabular-nums">
            סכום מקורי: {formatMoney(originalAmount, currency)}
          </span>
        </div>

        <div className="mt-1.5 text-balance font-semibold leading-none tracking-tight text-ink tabular-nums">
          {formatMoney(remainingBalance, currency)}
        </div>

        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-subtle/90">
          <div
            className={`h-full rounded-full transition-progress ${
              isUsed
                ? "bg-ink-muted"
                : "bg-gradient-to-l from-brand to-[#38bdf8]"
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* One-Tap Copy Code & Check Online Balance (only when online & redeemUrl exists) */}
        {!isOffline && redeemWebsiteUrl && (
          <div className="mt-3">
            <button
              id="check-balance-online-button"
              type="button"
              onClick={handleOneTapCheckBalance}
              data-url={redeemWebsiteUrl}
              className="flex w-full items-center justify-between gap-2 rounded-full border border-brand/20 bg-brand-soft px-3.5 py-2 text-xs font-semibold text-brand-text transition-colors duration-fast ease-house hover:bg-brand-solid hover:text-white"
            >
              <span className="flex min-w-0 items-center gap-2">
                {cardCode ? (
                  <Copy className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="truncate">
                  {cardCode
                    ? `העתק קוד ובדוק יתרה ב-${item.merchantOrIssuer}`
                    : `בדוק יתרה באתר ${item.merchantOrIssuer}`}
                </span>
              </span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-80" />
            </button>
          </div>
        )}

        {isOffline ? (
          <div className="mt-3 flex items-center gap-2 rounded-control border border-warning/25 bg-warning-soft/75 px-3 py-2 text-xs text-warning">
            <WifiOff className="h-3.5 w-3.5 shrink-0" />
            <span>
              מצב לא מקוון — ניתן להציג ברקוד וקודים לקופאי. עדכון יתרה יתאפשר
              כשיחזור החיבור.
            </span>
          </div>
        ) : (
          <>
            {/* 3-Tab Smart Balance Pill Switcher with Gliding Liquid Glass Indicator */}
            <div
              role="tablist"
              onKeyDown={onTabListKeyDown}
              aria-label="אפשרויות עדכון יתרה"
              className="mt-3 rounded-full bg-subtle/85 p-0.5"
            >
              <div className="relative grid grid-cols-3">
                <span
                  aria-hidden="true"
                  className="liquid-tab-indicator pointer-events-none absolute inset-y-0 right-0 w-1/3 rounded-full"
                  style={{
                    transform: `translate3d(${
                      (effectiveTab === "deduct"
                        ? 0
                        : effectiveTab === "set"
                          ? 1
                          : 2) * -100
                    }%, 0, 0)`,
                  }}
                />
                <button
                  id="balance-tab-deduct"
                  type="button"
                  role="tab"
                  aria-selected={effectiveTab === "deduct"}
                  tabIndex={effectiveTab === "deduct" ? 0 : -1}
                  disabled={isUsed}
                  onClick={() => {
                    setActiveTab("deduct");
                    setDeductError(null);
                  }}
                  className={`relative z-10 flex items-center justify-center gap-1 rounded-full px-1.5 py-1.5 text-caption font-semibold transition-colors duration-base ease-house disabled:opacity-40 sm:px-2 sm:text-xs ${
                    effectiveTab === "deduct"
                      ? "text-brand-text"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  <Minus className="h-3.5 w-3.5 shrink-0" />
                  <span>ניכוי</span>
                </button>

                <button
                  id="balance-tab-set"
                  type="button"
                  role="tab"
                  aria-selected={effectiveTab === "set"}
                  tabIndex={effectiveTab === "set" ? 0 : -1}
                  onClick={() => {
                    setActiveTab("set");
                    setSetError(null);
                  }}
                  className={`relative z-10 flex items-center justify-center gap-1 rounded-full px-1.5 py-1.5 text-caption font-semibold transition-colors duration-base ease-house sm:px-2 sm:text-xs ${
                    effectiveTab === "set"
                      ? "text-brand-text"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                  <span>יתרה</span>
                </button>

                <button
                  id="balance-tab-ai"
                  type="button"
                  role="tab"
                  aria-selected={effectiveTab === "ai"}
                  tabIndex={effectiveTab === "ai" ? 0 : -1}
                  onClick={() => {
                    setActiveTab("ai");
                    setAiError(null);
                  }}
                  className={`relative z-10 flex items-center justify-center gap-1 rounded-full px-1.5 py-1.5 text-caption font-semibold transition-colors duration-base ease-house sm:px-2 sm:text-xs ${
                    effectiveTab === "ai"
                      ? "text-brand-text"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span>מתמונה או הודעה</span>
                </button>
              </div>
            </div>

            <div key={effectiveTab} className="animate-tab-panel-in">
            {/* Tab 1: Deduct Spend (default for active cards) */}
            {effectiveTab === "deduct" && !isUsed && (
              <form onSubmit={handleDeductSubmit} noValidate className="mt-3">
                <div className="flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <input
                      id="deduct-balance-input"
                      type="number"
                      inputMode="decimal"
                      min="0.01"
                      max={remainingBalance}
                      step="0.01"
                      value={spendInput}
                      onChange={(e) => {
                        setSpendInput(e.target.value);
                        if (deductError) setDeductError(null);
                      }}
                      aria-label="סכום השימוש"
                      aria-invalid={deductError ? true : undefined}
                      aria-describedby={deductError ? "deduct-balance-error" : undefined}
                      placeholder={`כמה השתמשת? (${symbol})`}
                      className="h-10 w-full rounded-full border border-hairline bg-card/90 px-4 text-base text-ink placeholder:text-ink-muted focus:border-brand sm:text-sm"
                    />
                  </div>
                  <GlassButton
                    id="deduct-balance-submit"
                    type="submit"
                    variant="brand"
                    size="sm"
                    loading={isSubmittingDeduct}
                    disabled={isBusy}
                    className="h-10 shrink-0 px-4"
                    icon={<Minus className="h-3.5 w-3.5" />}
                  >
                    עדכן יתרה
                  </GlassButton>
                </div>
                {deductError && (
                  <p
                    id="deduct-balance-error"
                    role="alert"
                    className="mt-1.5 flex items-center gap-1 text-xs font-medium text-danger"
                  >
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{deductError}</span>
                  </p>
                )}
              </form>
            )}

            {/* Tab 2: Direct Set Remaining Balance */}
            {effectiveTab === "set" && (
              <form onSubmit={handleSetSubmit} noValidate className="mt-3 space-y-2">
                <div className="flex gap-2">
                  <input
                    id="set-balance-input"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={setInput}
                    onChange={(e) => {
                      setSetInput(e.target.value);
                      if (setError) setSetError(null);
                    }}
                    aria-label="יתרה נוכחית"
                    aria-invalid={setError ? true : undefined}
                    aria-describedby={setError ? "set-balance-error" : undefined}
                    placeholder={`יתרה נוכחית (${symbol})`}
                    className="h-10 min-w-0 flex-1 rounded-full border border-hairline bg-card/90 px-4 text-base text-ink placeholder:text-ink-muted focus:border-brand sm:text-sm"
                  />
                  <GlassButton
                    id="set-balance-submit"
                    type="submit"
                    variant="brand"
                    size="sm"
                    loading={isSubmittingSet}
                    disabled={isBusy}
                    className="h-10 shrink-0 px-4"
                    icon={<Check className="h-3.5 w-3.5" />}
                  >
                    שמור יתרה
                  </GlassButton>
                </div>
                <input
                  id="set-balance-note"
                  type="text"
                  maxLength={120}
                  value={setNote}
                  onChange={(e) => setSetNote(e.target.value)}
                  aria-label="הערה אופציונלית"
                  placeholder="הערה אופציונלית (למשל: אתר BUYME)"
                  className="h-9 w-full rounded-full border border-hairline bg-card/90 px-4 text-base text-ink placeholder:text-ink-muted focus:border-brand sm:text-xs"
                />
                {setError && (
                  <p
                    id="set-balance-error"
                    role="alert"
                    className="flex items-center gap-1 text-xs font-medium text-danger"
                  >
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{setError}</span>
                  </p>
                )}
              </form>
            )}

            {/* Tab 3: AI Sync from SMS / WhatsApp / Balance Screenshot */}
            {effectiveTab === "ai" && (
              <form onSubmit={handleAiAnalyze} className="mt-3 space-y-2.5">
                <input
                  ref={aiFileInputRef}
                  id="ai-sync-image-input"
                  type="file"
                  accept="image/*"
                  onChange={handleAiFileSelected}
                  className="hidden"
                />

                <textarea
                  id="ai-sync-text"
                  rows={3}
                  maxLength={2000}
                  value={aiText}
                  onChange={(e) => {
                    setAiText(e.target.value);
                    if (aiError) setAiError(null);
                  }}
                  aria-label="הודעת יתרה או חיוב"
                  aria-invalid={aiError ? true : undefined}
                  aria-describedby={aiError ? "ai-sync-error" : undefined}
                  placeholder="הדבק הודעת SMS/וואטסאפ עם יתרה או חיוב..."
                  className="block w-full resize-none rounded-control border border-hairline bg-card/90 px-3.5 py-2.5 text-base text-ink placeholder:text-ink-muted focus:border-brand sm:text-xs"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <button
                      id="ai-sync-upload-button"
                      type="button"
                      disabled={aiAnalyzing}
                      onClick={() => aiFileInputRef.current?.click()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-hairline bg-card/90 px-3.5 text-xs font-medium text-ink-secondary transition-colors duration-fast ease-house hover:border-brand hover:text-brand-text"
                    >
                      <Camera className="h-3.5 w-3.5 shrink-0" />
                      <span>{aiFile ? "החלף צילום מסך" : "צרף צילום מסך"}</span>
                    </button>
                    {aiFile && (
                      <span className="inline-flex max-w-[140px] items-center gap-1 rounded-full bg-subtle px-2.5 py-1 text-caption text-ink-secondary">
                        <span dir="ltr" className="truncate font-mono">
                          {aiFile.name}
                        </span>
                        <button
                          type="button"
                          aria-label="הסר צילום מסך"
                          onClick={() => setAiFile(null)}
                          className="text-ink-muted hover:text-danger"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    )}
                  </div>

                  <button
                    id="ai-sync-analyze"
                    type="submit"
                    disabled={aiAnalyzing || (!aiText.trim() && !aiFile)}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-50 ${
                      aiSuggestion ? "pill-active" : "liquid-brand-btn"
                    }`}
                  >
                    {aiAnalyzing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    <span>{aiAnalyzing ? "מנתח..." : "נתח יתרה"}</span>
                  </button>
                </div>

                {aiError && (
                  <p
                    id="ai-sync-error"
                    role="alert"
                    className="flex items-start gap-1.5 text-xs font-medium text-danger"
                  >
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{aiError}</span>
                  </p>
                )}

                {aiSuggestion && (
                  <div
                    id="ai-sync-preview"
                    className="rounded-control border border-brand/25 bg-brand-soft/65 p-3.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-semibold text-brand-text">
                        {aiSuggestion.summaryHebrew}
                      </div>
                      <span className="shrink-0 rounded-full bg-card/90 px-2.5 py-0.5 text-caption font-medium text-ink-muted">
                        {aiSuggestion.usedAi ? "זוהה אוטומטית" : "זוהה מהטקסט"}
                      </span>
                    </div>

                    <div className="mt-2 flex items-center justify-between gap-2 text-ink-secondary tabular-nums">
                      <span>
                        יתרה נוכחית: {formatMoney(remainingBalance, currency)}
                      </span>
                      <span className="font-bold text-ink">
                        חדשה:{" "}
                        {formatMoney(aiSuggestion.suggestedNewBalance, currency)}
                      </span>
                    </div>

                    <div className="mt-3 flex items-center gap-2">
                      <button
                        id="ai-sync-apply"
                        type="button"
                        disabled={aiApplying || isBusy}
                        onClick={handleApplyAiSuggestion}
                        className="liquid-brand-btn inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold disabled:opacity-60"
                      >
                        {aiApplying ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                        אשר ועדכן יתרה
                      </button>
                      <button
                        type="button"
                        disabled={aiApplying}
                        onClick={() => setAiSuggestion(null)}
                        className="rounded-full border border-hairline bg-card/90 px-3.5 py-2 text-xs font-semibold text-ink-secondary hover:bg-subtle"
                      >
                        ביטול
                      </button>
                    </div>
                  </div>
                )}
              </form>
            )}
            </div>
          </>
        )}
      </div>

      {/* Collapsible Usage & Balance History Timeline */}
      {history.length > 0 && (
        <div className="rounded-card border border-hairline/80 bg-card-solid shadow-card">
          <button
            id="balance-history-toggle"
            type="button"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-xs font-semibold text-ink-secondary hover:text-ink"
          >
            <span className="flex items-center gap-2">
              <History className="h-3.5 w-3.5 text-brand-text" />
              <span>היסטוריית שימוש ויתרה ({history.length})</span>
            </span>
            {historyOpen ? (
              <ChevronUp className="h-4 w-4 text-ink-muted" />
            ) : (
              <ChevronDown className="h-4 w-4 text-ink-muted" />
            )}
          </button>

          {historyOpen && (
            <ul
              id="balance-history-list"
              className="divide-y divide-hairline border-t border-hairline px-4"
            >
              {history.map((entry) => {
                const isNegative = entry.delta < 0;
                const isPositive = entry.delta > 0;
                return (
                  <li
                    key={entry.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-ink">
                          {HISTORY_LABELS[entry.type]}
                        </span>
                        {entry.actorName && (
                          <span className="text-caption text-ink-muted">
                            · {entry.actorName}
                          </span>
                        )}
                      </div>
                      {entry.note && (
                        <p className="mt-0.5 truncate text-caption text-ink-secondary">
                          {entry.note}
                        </p>
                      )}
                      <div className="mt-0.5 text-caption text-ink-muted">
                        {formatHebrewDateTime(entry.timestamp)}
                      </div>
                    </div>

                    <div className="shrink-0 text-left tabular-nums">
                      <div
                        dir="ltr"
                        className={`inline-flex items-baseline justify-end gap-0.5 font-semibold ${
                          isNegative
                            ? "text-danger"
                            : isPositive
                              ? "text-success"
                              : "text-ink-muted"
                        }`}
                      >
                        {isNegative && <span>-</span>}
                        {isPositive && <span>+</span>}
                        <span>{symbol}</span>
                        <span>{formatHebrewNumber(Math.abs(entry.delta))}</span>
                      </div>
                      <div className="text-caption text-ink-muted">
                        יתרה: {formatMoney(entry.newBalance, currency)}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
