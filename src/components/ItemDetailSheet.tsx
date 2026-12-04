"use client";

import { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Gift,
  Minus,
  Paperclip,
  ReceiptText,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import {
  VAULT_TYPE_REGISTRY,
  formatHebrewDate,
  formatMoney,
  getDaysUntilExpiry,
  isBalanceItem,
  type VaultItem,
} from "@/types/vault";

interface ItemDetailSheetProps {
  item: VaultItem;
  todayIso: string | null;
  copiedItemId: string | null;
  onClose: () => void;
  onCopyCode: (id: string, value: string) => void;
  onDeductBalance: (id: string, amountSpent: number) => void;
  onToggleUsed: (id: string) => void;
  onDelete: (id: string) => void;
}

export function ItemDetailSheet({
  item,
  todayIso,
  copiedItemId,
  onClose,
  onCopyCode,
  onDeductBalance,
  onToggleUsed,
  onDelete,
}: ItemDetailSheetProps) {
  const [spendInput, setSpendInput] = useState("");
  const typeConfig = VAULT_TYPE_REGISTRY[item.itemType];
  const balanceItem = isBalanceItem(item);
  const cardCode = balanceItem ? item.metadata.cardCode : undefined;
  const pinCode =
    item.itemType === "gift_card" ? item.metadata.pinCode : undefined;
  const daysLeft = getDaysUntilExpiry(item.expiresAt, todayIso);
  const isUsed = item.status === "used";

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const handleDeductSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(spendInput);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    onDeductBalance(item.id, parsed);
    setSpendInput("");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-ink/40 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-sheet-title"
    >
      <div
        className="animate-sheet-up pb-safe max-h-[90dvh] w-full max-w-lg overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y rounded-t-3xl bg-card shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle (mobile visual affordance) */}
        <div className="flex justify-center pt-3 sm:hidden">
          <div className="h-1.5 w-10 rounded-full bg-hairline" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div
              className={`mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${typeConfig.accentClass}`}
            >
              {item.itemType === "gift_card" && <Gift className="h-5 w-5" />}
              {item.itemType === "store_credit" && (
                <ReceiptText className="h-5 w-5" />
              )}
              {item.itemType === "document" && <FileText className="h-5 w-5" />}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-ink-muted">
                {item.merchantOrIssuer} · {typeConfig.labelSingular}
              </p>
              <h2
                id="detail-sheet-title"
                className="mt-0.5 text-lg font-bold text-ink"
              >
                {item.title}
              </h2>
            </div>
          </div>
          <button
            id="close-detail-sheet"
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-subtle text-ink-secondary transition-colors hover:bg-hairline hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-5 px-5 py-5">
          {/* Balance Panel + Partial Deduction */}
          {balanceItem && (
            <div className="rounded-2xl border border-hairline bg-canvas p-4">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-medium text-ink-secondary">
                  יתרה זמינה
                </span>
                <span className="text-xs text-ink-muted tabular-nums">
                  סכום מקורי:{" "}
                  {formatMoney(
                    item.metadata.originalAmount,
                    item.metadata.currency
                  )}
                </span>
              </div>
              <div className="mt-1 text-3xl font-bold tracking-tight text-brand tabular-nums">
                {formatMoney(
                  item.metadata.remainingBalance,
                  item.metadata.currency
                )}
              </div>

              {!isUsed && item.metadata.remainingBalance > 0 && (
                <form
                  onSubmit={handleDeductSubmit}
                  className="mt-4 flex items-center gap-2"
                >
                  <input
                    id="deduct-balance-input"
                    type="number"
                    inputMode="decimal"
                    min="1"
                    max={item.metadata.remainingBalance}
                    step="0.01"
                    value={spendInput}
                    onChange={(e) => setSpendInput(e.target.value)}
                    placeholder="כמה ניצלת? (₪)"
                    className="h-10 min-w-0 flex-1 rounded-xl border border-hairline bg-card px-3 text-base sm:text-sm text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
                  />
                  <button
                    id="deduct-balance-submit"
                    type="submit"
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-brand px-4 text-sm font-medium text-white transition-colors hover:bg-brand-hover"
                  >
                    <Minus className="h-4 w-4" />
                    עדכן יתרה
                  </button>
                </form>
              )}
            </div>
          )}

          {/* Code & PIN Box */}
          {(cardCode || pinCode) && (
            <div className="space-y-2.5">
              {cardCode && (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-hairline bg-card px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-ink-muted">
                      קוד שובר / מספר כרטיס
                    </div>
                    <div
                      dir="ltr"
                      className="mt-0.5 truncate font-mono text-base font-semibold tracking-wider text-ink"
                    >
                      {cardCode}
                    </div>
                  </div>
                  <button
                    id="sheet-copy-code"
                    type="button"
                    onClick={() => onCopyCode(item.id, cardCode)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
                      copiedItemId === item.id
                        ? "bg-success-soft text-success"
                        : "bg-brand-soft text-brand hover:bg-brand hover:text-white"
                    }`}
                  >
                    {copiedItemId === item.id ? (
                      <>
                        <Check className="h-4 w-4" />
                        הועתק
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" />
                        העתק
                      </>
                    )}
                  </button>
                </div>
              )}

              {pinCode && (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-hairline bg-card px-4 py-3">
                  <div>
                    <div className="text-[11px] font-medium text-ink-muted">
                      קוד סודי (PIN / CVV)
                    </div>
                    <div
                      dir="ltr"
                      className="mt-0.5 font-mono text-base font-semibold tracking-widest text-ink"
                    >
                      {pinCode}
                    </div>
                  </div>
                  <button
                    id="sheet-copy-pin"
                    type="button"
                    onClick={() => onCopyCode(`${item.id}-pin`, pinCode)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
                      copiedItemId === `${item.id}-pin`
                        ? "bg-success-soft text-success"
                        : "bg-subtle text-ink-secondary hover:bg-hairline"
                    }`}
                  >
                    {copiedItemId === `${item.id}-pin` ? (
                      <>
                        <Check className="h-4 w-4" />
                        הועתק
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" />
                        העתק
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Metadata Details Grid */}
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl bg-subtle/60 p-3">
              <dt className="flex items-center gap-1 text-xs text-ink-muted">
                <Clock className="h-3.5 w-3.5" />
                תאריך תפוגה
              </dt>
              <dd className="mt-1 font-medium text-ink">
                {item.expiresAt ? (
                  <>
                    {formatHebrewDate(item.expiresAt)}
                    {daysLeft !== null && daysLeft >= 0 && !isUsed && (
                      <span className="block text-xs text-ink-muted">
                        בעוד {daysLeft} ימים
                      </span>
                    )}
                  </>
                ) : (
                  "ללא תפוגה"
                )}
              </dd>
            </div>

            {item.itemType === "document" ? (
              <div className="rounded-xl bg-subtle/60 p-3">
                <dt className="text-xs text-ink-muted">קטגוריה / שיוך</dt>
                <dd className="mt-1 font-medium text-ink">
                  {item.metadata.documentCategory}
                  {item.metadata.ownerName && ` · ${item.metadata.ownerName}`}
                </dd>
              </div>
            ) : item.itemType === "store_credit" ? (
              <div className="rounded-xl bg-subtle/60 p-3">
                <dt className="text-xs text-ink-muted">סניף / קבלה</dt>
                <dd className="mt-1 font-medium text-ink">
                  {item.metadata.branch || "לא צוין"}
                  {item.metadata.receiptNumber && (
                    <span
                      dir="ltr"
                      className="block font-mono text-xs text-ink-muted"
                    >
                      {item.metadata.receiptNumber}
                    </span>
                  )}
                </dd>
              </div>
            ) : (
              <div className="rounded-xl bg-subtle/60 p-3">
                <dt className="text-xs text-ink-muted">נוסף על ידי</dt>
                <dd className="mt-1 font-medium text-ink">
                  {item.createdByName}
                </dd>
              </div>
            )}
          </dl>

          {/* Redeem URL for Gift Cards */}
          {item.itemType === "gift_card" && item.metadata.redeemUrl && (
            <a
              href={item.metadata.redeemUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between rounded-xl border border-hairline px-4 py-3 text-sm font-medium text-brand transition-colors hover:bg-brand-soft/50"
            >
              <span>מעבר לאתר המימוש</span>
              <ExternalLink className="h-4 w-4" />
            </a>
          )}

          {/* Notes */}
          {item.notes && (
            <div className="rounded-xl bg-subtle/50 p-3.5 text-sm leading-relaxed text-ink-secondary">
              <div className="mb-1 text-xs font-semibold text-ink-muted">
                הערות
              </div>
              {item.notes}
            </div>
          )}

          {/* Attachments Preview (Phase 2 wires persistent uploads to Supabase Signed URLs) */}
          {item.attachments.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-ink-muted">
                  קבצים מצורפים ({item.attachments.length})
                </span>
                <span className="text-[11px] text-ink-muted">
                  אחסון ענן מוצפן יחובר בשלב 2
                </span>
              </div>
              <ul className="space-y-2.5">
                {item.attachments.map((att) => (
                  <li
                    key={att.id}
                    className="overflow-hidden rounded-xl border border-hairline bg-card"
                  >
                    {att.previewUrl && (
                      <div className="border-b border-hairline bg-canvas p-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={att.previewUrl}
                          alt={att.fileName}
                          className="max-h-56 w-full rounded-lg object-contain"
                        />
                      </div>
                    )}
                    <div className="flex items-center justify-between px-3.5 py-2.5 text-sm">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Paperclip className="h-4 w-4 shrink-0 text-brand" />
                        <span dir="ltr" className="truncate font-mono text-xs">
                          {att.fileName}
                        </span>
                      </div>
                      <span className="shrink-0 text-xs text-ink-muted tabular-nums">
                        {(att.fileSizeBytes / 1024).toFixed(0)} KB
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Action Footer */}
          <div className="flex items-center justify-between gap-3 border-t border-hairline pt-4">
            {balanceItem ? (
              <button
                id="toggle-used-button"
                type="button"
                onClick={() => onToggleUsed(item.id)}
                className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${
                  isUsed
                    ? "bg-subtle text-ink hover:bg-hairline"
                    : "bg-success-soft text-success hover:bg-success hover:text-white"
                }`}
              >
                {isUsed ? (
                  <>
                    <RotateCcw className="h-4 w-4" />
                    החזר לפעיל
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    סמן כנוצל במלואו
                  </>
                )}
              </button>
            ) : (
              <div className="flex-1 text-xs text-ink-muted">
                מסמך שמור בכספת המשפחתית
              </div>
            )}

            <button
              id="delete-item-button"
              type="button"
              onClick={() => onDelete(item.id)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-medium text-danger transition-colors hover:bg-danger hover:text-white"
            >
              <Trash2 className="h-4 w-4" />
              מחק
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
