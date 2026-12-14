"use client";

import { AlertTriangle } from "lucide-react";
import type { VaultSummaryMetrics } from "@/hooks/useVaultFilters";
import { formatMoney } from "@/types/vault";

export interface VaultHeroCardProps {
  summary: VaultSummaryMetrics;
  onOpenExpiry: () => void;
}

export function VaultHeroCard({ summary, onOpenExpiry }: VaultHeroCardProps) {
  return (
    <section
      id="home-balance-hero"
      aria-label="סיכום יתרות"
      className="liquid-hero mb-4 overflow-hidden rounded-[26px] p-4 text-white sm:mb-5 sm:rounded-[30px] sm:p-6"
    >
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2 sm:block">
            <p className="text-[11px] font-medium tracking-wide text-white/80 sm:text-xs">
              יתרת שוברים וזיכויים זמינה
            </p>
          </div>

          <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <div className="text-[2.15rem] font-bold leading-none tracking-tight tabular-nums sm:text-[2.65rem]">
              {formatMoney(summary.totalBalanceIls, "ILS")}
            </div>
            {summary.secondaryCurrencies.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-white/95 tabular-nums">
                {summary.secondaryCurrencies.map((curr) => (
                  <span
                    key={curr}
                    className="rounded-full border border-white/25 bg-white/16 px-2.5 py-0.5 text-[11px] font-semibold backdrop-blur-md"
                  >
                    + {formatMoney(summary.totalsByCurrency[curr], curr)}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Unified Frosted Glass Counter Capsule */}
        <div className="inline-flex w-fit items-center gap-2.5 rounded-full border border-white/22 bg-white/14 px-3 py-1.5 text-[11.5px] backdrop-blur-md sm:px-3.5 sm:text-xs">
          <div className="flex items-center gap-1.5">
            <span className="font-bold tabular-nums">
              {summary.activeVouchersCount}
            </span>
            <span className="text-white/85">שוברים פעילים</span>
          </div>
          <span
            aria-hidden="true"
            className="h-3.5 w-px shrink-0 bg-white/25"
          />
          <div className="flex items-center gap-1.5">
            <span className="font-bold tabular-nums">
              {summary.documentsCount}
            </span>
            <span className="text-white/85">מסמכים</span>
          </div>
        </div>
      </div>

      {/* Expiring Soon or Expired Frosted Alert Capsule */}
      {(summary.expiringSoon.length > 0 || summary.expiredActive.length > 0) && (
        <button
          id="expiring-soon-banner"
          type="button"
          onClick={onOpenExpiry}
          className="mt-3.5 flex w-full items-center justify-between gap-2.5 rounded-2xl border border-white/22 bg-white/15 px-3.5 py-2 text-right text-xs backdrop-blur-md transition-all hover:bg-white/22 active:scale-[0.99]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#FFE08A]" />
            <span className="truncate font-medium">
              {summary.expiringSoon.length > 0
                ? summary.expiringSoon.length === 1
                  ? `פג תוקף בקרוב: ${summary.expiringSoon[0].title}`
                  : `${summary.expiringSoon.length} פריטים שפג תוקפם ב-30 הימים הקרובים`
                : `${summary.expiredActive.length} פריטים שפג תוקפם — לחץ לבדיקה`}
            </span>
          </div>
          <span className="shrink-0 text-[11px] font-semibold text-[#FFE08A]">
            לתזכורות
          </span>
        </button>
      )}
    </section>
  );
}
