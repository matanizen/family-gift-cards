"use client";

import { AlertTriangle, ArrowUpDown, Tag, X } from "lucide-react";
import type {
  VaultNavTab,
  VaultSummaryMetrics,
  VaultVoucherFilter,
} from "@/hooks/useVaultFilters";
import { VAULT_SORT_OPTIONS, type VaultSortOption } from "@/lib/vault-sort";
import { formatMoney } from "@/types/vault";

export interface VaultFilterBarProps {
  activeTab: VaultNavTab;
  searchQuery: string;
  summary: VaultSummaryMetrics;
  voucherFilter: VaultVoucherFilter;
  onVoucherFilterChange: (filter: VaultVoucherFilter) => void;
  allDocumentCategories: string[];
  effectiveDocCategoryFilter: string;
  onDocCategoryFilterChange: (category: string) => void;
  tabScopedTags: string[];
  activeTagFilter: string | null;
  onToggleTagFilter: (tag: string) => void;
  onClearTagFilter: () => void;
  visibleCount: number;
  effectiveSortBy: VaultSortOption;
  onSortChange: (sort: VaultSortOption) => void;
  onOpenExpiry: () => void;
}

const VOUCHER_FILTER_PILLS: { id: VaultVoucherFilter; label: string }[] = [
  { id: "all", label: "הכל" },
  { id: "gift_card", label: "שוברי מתנה" },
  { id: "store_credit", label: "זיכויים" },
  { id: "used", label: "נוצלו" },
];

export function VaultFilterBar({
  activeTab,
  searchQuery,
  summary,
  voucherFilter,
  onVoucherFilterChange,
  allDocumentCategories,
  effectiveDocCategoryFilter,
  onDocCategoryFilterChange,
  tabScopedTags,
  activeTagFilter,
  onToggleTagFilter,
  onClearTagFilter,
  visibleCount,
  effectiveSortBy,
  onSortChange,
  onOpenExpiry,
}: VaultFilterBarProps) {
  return (
    <>
      {/* Contextual Sub-Filters */}
      {!searchQuery && activeTab === "vouchers" && (
        <>
          {/* Compact Multi-Currency Active Vouchers Summary Strip */}
          <div
            id="vouchers-summary-strip"
            className="surface-card mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[20px] px-3.5 py-2.5"
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-caption font-medium text-ink-muted">
                יתרה פעילה
              </span>
              <span className="text-subhead font-bold text-brand-text tabular-nums">
                {formatMoney(summary.totalBalanceIls, "ILS")}
              </span>
              {summary.secondaryCurrencies.map((curr) => (
                <span
                  key={curr}
                  className="rounded-full bg-brand-soft px-2 py-0.5 text-caption font-semibold text-brand-text tabular-nums"
                >
                  + {formatMoney(summary.totalsByCurrency[curr], curr)}
                </span>
              ))}
              <span className="text-caption text-ink-muted tabular-nums">
                · {summary.activeVouchersCount} פעילים
              </span>
            </div>

            {summary.expiringVouchersSoon.length > 0 && (
              <button
                type="button"
                onClick={onOpenExpiry}
                className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2.5 py-1 text-caption font-semibold text-warning transition-colors hover:bg-warning-solid hover:text-white"
              >
                <AlertTriangle className="h-3 w-3 shrink-0" />
                <span>
                  {summary.expiringVouchersSoon.length === 1
                    ? "שובר 1 פג תוקף בקרוב"
                    : `${summary.expiringVouchersSoon.length} פגי תוקף בקרוב`}
                </span>
              </button>
            )}
          </div>

          <div
            id="voucher-filter-bar"
            className="mb-3 flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible"
          >
            {VOUCHER_FILTER_PILLS.map((pill) => {
              const active = voucherFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  id={`voucher-filter-${pill.id}`}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onVoucherFilterChange(pill.id)}
                  className={`min-h-11 shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all focus-visible:outline-offset-[-3px] active:scale-95 ${
                    active
                      ? "liquid-brand-btn text-white underline decoration-2 underline-offset-4 focus-visible:outline-white"
                      : "control-pill text-ink-secondary hover:text-ink"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        </>
      )}

      {!searchQuery && activeTab === "documents" && (
        <div
          id="doc-filter-bar"
          className="mb-3 flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible"
        >
          {["הכל", ...allDocumentCategories].map((cat) => {
            const active =
              effectiveDocCategoryFilter.toLowerCase() === cat.toLowerCase();
            return (
              <button
                key={cat}
                id={`doc-filter-${cat}`}
                type="button"
                aria-pressed={active}
                onClick={() => onDocCategoryFilterChange(cat)}
                className={`min-h-11 shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all focus-visible:outline-offset-[-3px] active:scale-95 ${
                  active
                    ? "liquid-brand-btn text-white underline decoration-2 underline-offset-4 focus-visible:outline-white"
                    : "control-pill text-ink-secondary hover:text-ink"
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      )}

      {/* Quiet Tag Filter Strip (Single-Row Scrollable Capsules) */}
      {!searchQuery && tabScopedTags.length > 0 && (
        <div
          id="tag-filter-bar"
          className="mb-3.5 flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible"
        >
          <span
            className="inline-flex shrink-0 items-center pl-0.5 text-ink-muted"
            title="סינון לפי תגית"
          >
            <Tag className="h-3.5 w-3.5" />
            <span className="sr-only">תגיות:</span>
          </span>
          {activeTagFilter && (
            <button
              id="clear-tag-filter"
              type="button"
              onClick={onClearTagFilter}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-caption font-semibold text-brand-text transition-colors hover:bg-brand-solid hover:text-white"
            >
              <X className="h-3 w-3" />
              נקה
            </button>
          )}
          {tabScopedTags.map((tag) => {
            const active =
              activeTagFilter !== null &&
              activeTagFilter.toLowerCase() === tag.toLowerCase();
            return (
              <button
                key={tag}
                id={`tag-filter-${tag}`}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleTagFilter(tag)}
                className={`min-h-11 shrink-0 rounded-full px-3 py-1 text-caption font-medium transition-all focus-visible:outline-offset-[-3px] active:scale-95 ${
                  active
                    ? "liquid-brand-btn text-white font-semibold underline decoration-2 underline-offset-4 focus-visible:outline-white"
                    : "control-pill text-ink-secondary hover:border-brand/30 hover:text-brand-text"
                }`}
              >
                #{tag}
              </button>
            );
          })}
        </div>
      )}

      {/* Section Heading & Smart Sort Pill */}
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-footnote font-semibold text-ink-secondary">
            {searchQuery
              ? `נמצאו ${visibleCount} תוצאות`
              : activeTab === "home"
                ? "פריטים פעילים בכספת"
                : activeTab === "vouchers"
                  ? "שוברים וזיכויים"
                  : "מסמכים חשובים"}
          </h2>
          {!searchQuery && (
            <span className="rounded-full bg-subtle/85 px-2 py-0.5 text-caption font-medium text-ink-muted tabular-nums">
              {visibleCount}
            </span>
          )}
          {activeTagFilter && (
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-caption font-semibold text-brand-text">
              #{activeTagFilter}
              <button
                type="button"
                aria-label={`הסר סינון תגית ${activeTagFilter}`}
                onClick={onClearTagFilter}
                className="-my-2 -ms-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          )}
        </div>

        {(visibleCount > 1 || effectiveSortBy !== "newest") && (
          <label className="relative inline-flex shrink-0 items-center">
            <ArrowUpDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-ink-muted" />
            <select
              id="vault-sort-select"
              aria-label="מיון פריטים"
              value={effectiveSortBy}
              onChange={(e) => onSortChange(e.target.value as VaultSortOption)}
              className="control-pill h-11 appearance-none rounded-full pr-7.5 pl-3 text-base font-medium text-ink-secondary transition-colors sm:text-xs"
            >
              {VAULT_SORT_OPTIONS.filter(
                (opt) =>
                  !opt.vouchersOnly ||
                  activeTab !== "documents" ||
                  Boolean(searchQuery)
              ).map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </>
  );
}
