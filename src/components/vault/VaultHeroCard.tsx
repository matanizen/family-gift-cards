"use client";

import { AlertTriangle } from "lucide-react";
import type { VaultSummaryMetrics } from "@/hooks/useVaultFilters";
import { AnimatedMoney } from "@/components/ui/AnimatedMoney";

export interface VaultHeroCardProps {
  summary: VaultSummaryMetrics;
  onOpenExpiry: () => void;
}

export function VaultHeroCard({ summary, onOpenExpiry }: VaultHeroCardProps) {
  return (
    <section
      id="home-balance-hero"
      aria-label="סיכום יתרות"
      className="hero-surface mb-4 overflow-hidden rounded-sheet p-4 text-white sm:mb-5 sm:rounded-sheet sm:p-6"
    >
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2 sm:block">
            <p className="text-caption type-body tracking-wide text-white sm:text-xs">
              יתרת שוברים וזיכויים זמינה
            </p>
          </div>

          <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <div className="text-hero font-semibold leading-none tracking-tight tabular-nums sm:text-hero-lg">
              <AnimatedMoney amount={summary.totalBalanceIls} currency="ILS" />
            </div>
            {summary.secondaryCurrencies.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-white tabular-nums">
                {summary.secondaryCurrencies.map((curr) => (
                  <span
                    key={curr}
                    className="rounded-full border border-white/20 bg-black/20 px-2.5 py-0.5 text-caption font-semibold"
                  >
                    +{" "}
                    <AnimatedMoney
                      amount={summary.totalsByCurrency[curr]}
                      currency={curr}
                    />
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Counter capsule on the opaque hero surface */}
        <div className="inline-flex w-fit items-center gap-2.5 rounded-full border border-white/20 bg-black/20 px-3 py-1.5 text-xs sm:px-3.5 sm:text-xs">
          <div className="flex items-center gap-1.5">
            <span className="font-bold tabular-nums">
              {summary.activeVouchersCount}
            </span>
            <span className="text-white">שוברים פעילים</span>
          </div>
          <span
            aria-hidden="true"
            className="h-3.5 w-px shrink-0 bg-white/20"
          />
          <div className="flex items-center gap-1.5">
            <span className="font-bold tabular-nums">
              {summary.documentsCount}
            </span>
            <span className="text-white">מסמכים</span>
          </div>
        </div>
      </div>

      {/* Expiring Soon or Expired Alert Capsule */}
      {(summary.expiringSoon.length > 0 || summary.expiredActive.length > 0) && (
        <button
          id="expiring-soon-banner"
          type="button"
          onClick={onOpenExpiry}
          className="mt-3.5 flex w-full items-center justify-between gap-2.5 rounded-control border border-gold-hero-text/40 bg-gold-hero-surface/55 px-3.5 py-2 text-right text-xs transition-control hover:bg-gold-hero-surface/45 active:scale-[0.99]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-gold-hero-text" />
            <span className="truncate type-body">
              {summary.expiringSoon.length > 0
                ? summary.expiringSoon.length === 1
                  ? `פג תוקף בקרוב: ${summary.expiringSoon[0].title}`
                  : `${summary.expiringSoon.length} פריטים שפג תוקפם ב-30 הימים הקרובים`
                : `${summary.expiredActive.length} פריטים שפג תוקפם — לחץ לבדיקה`}
            </span>
          </div>
          <span className="shrink-0 text-caption type-action text-gold-hero-text">
            לתזכורות
          </span>
        </button>
      )}
    </section>
  );
}
