"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowUpDown, Check, ChevronDown, Tag, X } from "lucide-react";
import type {
  VaultNavTab,
  VaultSummaryMetrics,
  VaultVoucherFilter,
} from "@/hooks/useVaultFilters";
import { VAULT_SORT_OPTIONS, type VaultSortOption } from "@/lib/vault-sort";
import { AnimatedMoney } from "@/components/ui/AnimatedMoney";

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

/**
 * Sort picker as a compact popover menu instead of a native <select>:
 * the native iOS menu rendered as a big grey block, and a tapped select
 * matches :focus-visible, leaving the blue focus ring hanging after
 * touch. A button only rings for keyboard focus. Menu follows the
 * MobileHeaderMenu popover pattern (solid surface, check on active).
 */
function SortMenu({
  options,
  value,
  onChange,
}: {
  options: readonly { id: VaultSortOption; label: string }[];
  value: VaultSortOption;
  onChange: (sort: VaultSortOption) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const activeLabel = options.find((o) => o.id === value)?.label ?? "";

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    // Escape must close even when focus is still on the trigger
    // (opened by click), not only inside the menu.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const closeAndRefocus = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    const idx = itemRefs.current.findIndex((el) => el === document.activeElement);
    if (e.key === "Escape") {
      e.preventDefault();
      closeAndRefocus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const dir = e.key === "ArrowDown" ? 1 : -1;
      const next = (idx + dir + options.length) % options.length;
      itemRefs.current[next]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      itemRefs.current[e.key === "Home" ? 0 : options.length - 1]?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={buttonRef}
        id="vault-sort-select"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="vault-sort-menu"
        aria-label={`מיון פריטים: ${activeLabel}`}
        data-value={value}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(e) => {
          if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !open) {
            e.preventDefault();
            setOpen(true);
            requestAnimationFrame(() => {
              const i = options.findIndex((o) => o.id === value);
              itemRefs.current[Math.max(0, i)]?.focus();
            });
          }
        }}
        className="compact-hit inline-flex h-11 items-center text-base font-medium text-ink-secondary transition-colors duration-fast ease-house hover:text-ink sm:text-xs"
      >
        <span className="compact-visual control-pill inline-flex h-9 items-center gap-1.5 rounded-full px-3">
          <ArrowUpDown className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
          <span>{activeLabel}</span>
          <ChevronDown
            aria-hidden="true"
            className={`h-3.5 w-3.5 text-ink-muted transition-transform duration-base ease-house ${open ? "rotate-180" : ""}`}
          />
        </span>
      </button>

      {open && (
        <div
          id="vault-sort-menu"
          role="menu"
          aria-label="מיון פריטים"
          onKeyDown={onMenuKeyDown}
          className="popover-surface animate-popover-in absolute end-0 top-[calc(100%+0.5rem)] z-50 w-56 max-w-[calc(100vw-2rem)] rounded-card p-1.5"
        >
          {options.map((opt, i) => {
            const active = opt.id === value;
            return (
              <button
                key={opt.id}
                ref={(el) => {
                  itemRefs.current[i] = el;
                }}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                data-sort-option={opt.id}
                onClick={() => {
                  onChange(opt.id);
                  closeAndRefocus();
                }}
                className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-control px-3 py-2 text-start text-sm transition-colors duration-fast ease-house hover:bg-subtle/80 active:scale-[0.99] ${
                  active ? "type-action text-brand-text" : "type-body text-ink"
                }`}
              >
                <span>{opt.label}</span>
                {active && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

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
            className="surface-card mb-3 flex flex-wrap items-center justify-between gap-2 rounded-card px-3.5 py-2.5"
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-caption font-medium text-ink-muted">
                יתרה פעילה
              </span>
              <span className="text-subhead font-bold text-brand-text tabular-nums">
                <AnimatedMoney amount={summary.totalBalanceIls} currency="ILS" />
              </span>
              {summary.secondaryCurrencies.map((curr) => (
                <span
                  key={curr}
                  className="rounded-full bg-brand-soft px-2 py-0.5 text-caption font-semibold text-brand-text tabular-nums"
                >
                  +{" "}
                  <AnimatedMoney
                    amount={summary.totalsByCurrency[curr]}
                    currency={curr}
                  />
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
                className="compact-hit -my-1.5 inline-flex items-center text-caption font-semibold text-warning transition-colors duration-fast ease-house"
              >
                <span className="compact-visual inline-flex h-8 items-center gap-1 rounded-full bg-warning-soft px-2.5 hover:bg-warning-solid hover:text-white">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>
                    {summary.expiringVouchersSoon.length === 1
                      ? "שובר 1 פג תוקף בקרוב"
                      : `${summary.expiringVouchersSoon.length} פגי תוקף בקרוב`}
                  </span>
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
                  className="compact-hit min-h-11 shrink-0 text-xs font-semibold active:scale-95"
                >
                  <span
                    className={`compact-visual inline-flex h-9 items-center rounded-full px-3.5 transition-control ${
                      active
                        ? "pill-active underline decoration-2 underline-offset-4"
                        : "control-pill text-ink-secondary hover:text-ink"
                    }`}
                  >
                    {pill.label}
                  </span>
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
                className="compact-hit min-h-11 shrink-0 text-xs font-semibold active:scale-95"
              >
                <span
                  className={`compact-visual inline-flex h-9 items-center rounded-full px-3.5 transition-control ${
                    active
                      ? "pill-active underline decoration-2 underline-offset-4"
                      : "control-pill text-ink-secondary hover:text-ink"
                  }`}
                >
                  {cat}
                </span>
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
                className="compact-hit min-h-11 shrink-0 text-caption font-medium active:scale-95"
              >
                <span
                  className={`compact-visual inline-flex h-8 items-center rounded-full px-3 transition-control ${
                    active
                      ? "pill-active underline decoration-2 underline-offset-4"
                      : "control-pill text-ink-secondary hover:border-brand/30 hover:text-brand-text"
                  }`}
                >
                  #{tag}
                </span>
              </button>
            );
          })}
          {/* Clear chip renders after the tags, not before them:
              appearing at the row start shifted every tag chip
              sideways on each filter tap. */}
          {activeTagFilter && (
            <button
              id="clear-tag-filter"
              type="button"
              onClick={onClearTagFilter}
              className="compact-hit inline-flex shrink-0 items-center text-caption font-semibold text-brand-text"
            >
              <span className="compact-visual inline-flex h-8 items-center gap-1 rounded-full bg-brand-soft px-2.5 transition-colors duration-fast ease-house hover:bg-brand-solid hover:text-white">
                <X className="h-3 w-3" />
                נקה
              </span>
            </button>
          )}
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
            <span className="rounded-full bg-subtle/80 px-2 py-0.5 text-caption font-medium text-ink-muted tabular-nums">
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
          <SortMenu
            options={VAULT_SORT_OPTIONS.filter(
              (opt) =>
                !opt.vouchersOnly ||
                activeTab !== "documents" ||
                Boolean(searchQuery)
            )}
            value={effectiveSortBy}
            onChange={onSortChange}
          />
        )}
      </div>
    </>
  );
}
