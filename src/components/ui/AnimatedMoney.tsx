"use client";

import NumberFlow from "@number-flow/react";
import {
  CURRENCY_SYMBOLS,
  formatMoney,
  type CurrencyCode,
} from "@/types/vault";

export interface AnimatedMoneyProps {
  amount: number;
  currency?: CurrencyCode;
  className?: string;
}

/**
 * Live balance amount with a NumberFlow digit roll (deduction /
 * mark-used / reactivate), preserving the existing money layout.
 *
 * NumberFlow does not support RTL locales, so only the digits go
 * through it: an LTR locale ("en-US" grouping/decimal separators
 * match the he-IL output of `formatMoney` — "1,054", "319.5") inside
 * a `dir="ltr"` wrapper, per DESIGN.md §7 (numbers stay LTR).
 *
 * The currency symbol stays outside NumberFlow. Visual placement is
 * unchanged — digits on the left, symbol on their right ("320 ₪" as
 * rendered today) via `flex-row-reverse` over symbol-then-digits.
 *
 * Accessibility/text: NumberFlow's shadow DOM holds digit wheels
 * (0–9 per digit), so the visual subtree is `aria-hidden` and a
 * visually-hidden `formatMoney` string carries the exact amount
 * for screen readers and text extraction, in the same DOM order
 * and format as every static amount in the app.
 *
 * Reduced motion: NumberFlow's `respectMotionPreference` defaults
 * to true, so the value swaps instantly under
 * `prefers-reduced-motion: reduce` — no information rides on the
 * animation alone (DESIGN.md §6). Timing is a choreographed
 * literal: 600ms house easing, slower than the 320ms component
 * token so the roll stays readable, faster than the library's
 * 900ms default.
 */
export function AnimatedMoney({
  amount,
  currency = "ILS",
  className = "",
}: AnimatedMoneyProps) {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const symbol = CURRENCY_SYMBOLS[currency] ?? currency;
  const timing = {
    duration: 600,
    easing: "cubic-bezier(0.22, 1, 0.36, 1)",
  };

  return (
    <span
      dir="ltr"
      data-animated-money=""
      className={`inline-flex items-baseline tabular-nums ${className}`}
    >
      <span className="sr-only">{formatMoney(safeAmount, currency)}</span>
      <span
        aria-hidden="true"
        className="inline-flex flex-row-reverse items-baseline"
      >
        <span>{symbol}</span>
        {"\u2009"}
        <NumberFlow
          value={safeAmount}
          locales="en-US"
          format={{ maximumFractionDigits: 2 }}
          transformTiming={timing}
          spinTiming={timing}
        />
      </span>
    </span>
  );
}
