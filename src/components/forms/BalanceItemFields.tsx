"use client";

import { ChevronDown } from "lucide-react";
import { GLASS_INPUT_CLASS } from "@/components/ui";
import { CURRENCY_SYMBOLS, type CurrencyCode } from "@/types/vault";

const MONO_FIELD_CLASS = `${GLASS_INPUT_CLASS} font-mono text-left`;

export interface BalanceItemFieldsProps {
  itemType: "gift_card" | "store_credit";
  isEdit: boolean;
  amount: string;
  remainingBalance: string;
  currency: CurrencyCode;
  expiresAt: string;
  cardCode: string;
  pinCode: string;
  redeemUrl: string;
  branch: string;
  receiptNumber: string;
  onMarkDirty: (field: string) => void;
  onClearError: () => void;
  onAmountChange: (value: string) => void;
  onRemainingBalanceChange: (value: string) => void;
  onCurrencyChange: (value: CurrencyCode) => void;
  onExpiresAtChange: (value: string) => void;
  onCardCodeChange: (value: string) => void;
  onPinCodeChange: (value: string) => void;
  onRedeemUrlChange: (value: string) => void;
  onBranchChange: (value: string) => void;
  onReceiptNumberChange: (value: string) => void;
}

export function BalanceItemFields({
  itemType,
  isEdit,
  amount,
  remainingBalance,
  currency,
  expiresAt,
  cardCode,
  pinCode,
  redeemUrl,
  branch,
  receiptNumber,
  onMarkDirty,
  onClearError,
  onAmountChange,
  onRemainingBalanceChange,
  onCurrencyChange,
  onExpiresAtChange,
  onCardCodeChange,
  onPinCodeChange,
  onRedeemUrlChange,
  onBranchChange,
  onReceiptNumberChange,
}: BalanceItemFieldsProps) {
  return (
    <>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:items-end">
        <div className="min-w-0">
          <label
            htmlFor="input-amount"
            className="mb-1.5 block text-xs font-semibold text-ink-secondary"
          >
            {isEdit
              ? `סכום מקורי (${CURRENCY_SYMBOLS[currency]}) *`
              : `סכום (${CURRENCY_SYMBOLS[currency]}) *`}
          </label>
          <div className="flex gap-2">
            <input
              id="input-amount"
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              required
              value={amount}
              onChange={(e) => {
                onMarkDirty("amount");
                onAmountChange(e.target.value);
                onClearError();
              }}
              placeholder="300"
              className={`${GLASS_INPUT_CLASS} flex-1`}
            />
            <div className="relative w-22 shrink-0">
              <select
                id="input-currency"
                aria-label="מטבע"
                value={currency}
                onChange={(e) => {
                  onMarkDirty("currency");
                  onCurrencyChange(e.target.value as CurrencyCode);
                }}
                className={`${GLASS_INPUT_CLASS} pl-7 pr-2.5 text-center font-medium`}
              >
                <option value="ILS">₪ ILS</option>
                <option value="USD">$ USD</option>
                <option value="EUR">€ EUR</option>
              </select>
              <ChevronDown className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
            </div>
          </div>
        </div>

        {isEdit ? (
          <div className="min-w-0">
            <label
              htmlFor="input-remaining-balance"
              className="mb-1.5 block text-xs font-semibold text-ink-secondary"
            >
              יתרה נוכחית ({CURRENCY_SYMBOLS[currency]}) *
            </label>
            <input
              id="input-remaining-balance"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              required
              value={remainingBalance}
              onChange={(e) => {
                onRemainingBalanceChange(e.target.value);
                onClearError();
              }}
              className={GLASS_INPUT_CLASS}
            />
          </div>
        ) : (
          <div className="min-w-0">
            <label
              htmlFor="input-expiry"
              className="mb-1.5 block text-xs font-semibold text-ink-secondary"
            >
              תאריך תפוגה
            </label>
            <input
              id="input-expiry"
              type="date"
              value={expiresAt}
              onChange={(e) => {
                onMarkDirty("expiresAt");
                onExpiresAtChange(e.target.value);
              }}
              className={GLASS_INPUT_CLASS}
            />
          </div>
        )}
      </div>

      {isEdit && (
        <div className="min-w-0">
          <label
            htmlFor="input-expiry"
            className="mb-1.5 block text-xs font-semibold text-ink-secondary"
          >
            תאריך תפוגה
          </label>
          <input
            id="input-expiry"
            type="date"
            value={expiresAt}
            onChange={(e) => {
              onMarkDirty("expiresAt");
              onExpiresAtChange(e.target.value);
            }}
            className={GLASS_INPUT_CLASS}
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:items-end">
        <div className="min-w-0">
          <label
            htmlFor="input-code"
            className="mb-1.5 block text-xs font-semibold text-ink-secondary"
          >
            קוד שובר / ברקוד
          </label>
          <input
            id="input-code"
            type="text"
            dir="ltr"
            value={cardCode}
            onChange={(e) => {
              onMarkDirty("cardCode");
              onCardCodeChange(e.target.value);
            }}
            placeholder="XXXX-XXXX-XXXX"
            className={MONO_FIELD_CLASS}
          />
        </div>
        {itemType === "gift_card" ? (
          <div className="min-w-0">
            <label
              htmlFor="input-pin"
              className="mb-1.5 block text-xs font-semibold text-ink-secondary"
            >
              קוד PIN / CVV
            </label>
            <input
              id="input-pin"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              dir="ltr"
              value={pinCode}
              onChange={(e) => {
                onMarkDirty("pinCode");
                onPinCodeChange(e.target.value);
              }}
              placeholder="1234"
              className={MONO_FIELD_CLASS}
            />
          </div>
        ) : (
          <div className="min-w-0">
            <label
              htmlFor="input-branch"
              className="mb-1.5 block text-xs font-semibold text-ink-secondary"
            >
              סניף
            </label>
            <input
              id="input-branch"
              type="text"
              value={branch}
              onChange={(e) => {
                onMarkDirty("branch");
                onBranchChange(e.target.value);
              }}
              placeholder="עזריאלי ת״א"
              className={GLASS_INPUT_CLASS}
            />
          </div>
        )}
      </div>

      {itemType === "gift_card" ? (
        <div className="min-w-0">
          <label
            htmlFor="input-redeem-url"
            className="mb-1.5 block text-xs font-semibold text-ink-secondary"
          >
            קישור לאתר המימוש (אופציונלי)
          </label>
          <input
            id="input-redeem-url"
            type="url"
            dir="ltr"
            value={redeemUrl}
            onChange={(e) => {
              onMarkDirty("redeemUrl");
              onRedeemUrlChange(e.target.value);
            }}
            placeholder="https://buyme.co.il"
            className={MONO_FIELD_CLASS}
          />
        </div>
      ) : (
        <div className="min-w-0">
          <label
            htmlFor="input-receipt-number"
            className="mb-1.5 block text-xs font-semibold text-ink-secondary"
          >
            מספר קבלה / זיכוי
          </label>
          <input
            id="input-receipt-number"
            type="text"
            dir="ltr"
            value={receiptNumber}
            onChange={(e) => {
              onMarkDirty("receiptNumber");
              onReceiptNumberChange(e.target.value);
            }}
            placeholder="IL-AZR-904821"
            className={MONO_FIELD_CLASS}
          />
        </div>
      )}
    </>
  );
}
