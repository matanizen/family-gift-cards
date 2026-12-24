"use client";

import { useMemo } from "react";
import type { VaultAggregatesSnapshot } from "@/lib/vault-pagination";
import { sortVaultItems, type VaultSortOption } from "@/lib/vault-sort";
import {
  DOCUMENT_CATEGORIES,
  getDaysUntilExpiry,
  isBalanceItem,
  type CurrencyCode,
  type DocumentCategory,
  type VaultItem,
} from "@/types/vault";

export type VaultNavTab = "home" | "vouchers" | "documents";
export type VaultVoucherFilter = "all" | "gift_card" | "store_credit" | "used";

export interface VaultSummaryMetrics {
  totalBalanceIls: number;
  totalsByCurrency: Record<CurrencyCode, number>;
  secondaryCurrencies: CurrencyCode[];
  activeVouchersCount: number;
  documentsCount: number;
  expiringSoon: VaultItem[];
  expiringVouchersSoon: VaultItem[];
  expiredActive: VaultItem[];
}

export interface UseVaultFiltersOptions {
  items: VaultItem[];
  todayIso: string | null;
  activeTab: VaultNavTab;
  voucherFilter: VaultVoucherFilter;
  docCategoryFilter: DocumentCategory | "הכל";
  activeTagFilter: string | null;
  searchQuery: string;
  sortBy: VaultSortOption;
  serverAggregates?: VaultAggregatesSnapshot | null;
  isTruncated?: boolean;
}

export function useVaultFilters({
  items,
  todayIso,
  activeTab,
  voucherFilter,
  docCategoryFilter,
  activeTagFilter,
  searchQuery,
  sortBy,
  serverAggregates = null,
  isTruncated = false,
}: UseVaultFiltersOptions) {
  // Merge default document categories with any user-defined custom categories present in items
  const allDocumentCategories = useMemo(() => {
    const list: string[] = [...DOCUMENT_CATEGORIES];
    const seen = new Set(list.map((c) => c.toLowerCase()));
    for (const item of items) {
      if (item.itemType !== "document") continue;
      const cat = item.metadata.documentCategory?.trim();
      if (!cat) continue;
      const key = cat.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(cat);
      }
    }
    return list;
  }, [items]);

  // Unique tags across the whole vault, ordered by frequency (for AddItemModal quick-pick)
  const allTags = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const item of items) {
      for (const tag of item.tags) {
        const key = tag.toLowerCase();
        const prev = counts.get(key);
        if (prev) prev.count += 1;
        else counts.set(key, { label: tag, count: 1 });
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "he"))
      .map((entry) => entry.label);
  }, [items]);

  // Aggregate summary metrics for the Family Wallet Hero
  const summary: VaultSummaryMetrics = useMemo(() => {
    const totalsByCurrency: Record<CurrencyCode, number> = {
      ILS: 0,
      USD: 0,
      EUR: 0,
    };
    let activeVouchersCount = 0;
    let documentsCount = 0;
    const expiringSoon: VaultItem[] = [];
    const expiredActive: VaultItem[] = [];
    const expiringVouchersSoon: VaultItem[] = [];

    for (const item of items) {
      // Skip undecryptable E2EE items so they never distort active counts or totals
      if (item.isE2ee && item.e2eePayload) continue;
      const days = getDaysUntilExpiry(item.expiresAt, todayIso);
      const isExpired =
        item.status === "expired" || (days !== null && days < 0);

      if (item.itemType === "document") {
        if (item.status === "active") documentsCount += 1;
      } else if (item.status === "active" && !isExpired) {
        activeVouchersCount += 1;
        totalsByCurrency[item.metadata.currency] +=
          item.metadata.remainingBalance;
      }

      if (item.status === "active") {
        if (isExpired) {
          expiredActive.push(item);
        } else if (days !== null && days >= 0 && days <= 30) {
          expiringSoon.push(item);
          if (isBalanceItem(item)) {
            expiringVouchersSoon.push(item);
          }
        }
      }
    }

    expiringSoon.sort((a, b) =>
      (a.expiresAt ?? "9999").localeCompare(b.expiresAt ?? "9999")
    );

    // When only a page of a large standard-mode vault is loaded, use exact
    // SQL-computed aggregates so hero balances & counts always cover 100% of items.
    const useSqlTotals = Boolean(
      isTruncated && serverAggregates && serverAggregates.e2eeCount === 0
    );
    const effectiveTotals: Record<CurrencyCode, number> = useSqlTotals
      ? {
          ILS: serverAggregates!.totalsByCurrency.ILS,
          USD: serverAggregates!.totalsByCurrency.USD,
          EUR: serverAggregates!.totalsByCurrency.EUR,
        }
      : totalsByCurrency;
    const effectiveActiveVouchers = useSqlTotals
      ? serverAggregates!.activeVouchersCount
      : activeVouchersCount;
    const effectiveDocuments = useSqlTotals
      ? serverAggregates!.documentsCount
      : documentsCount;

    const secondaryCurrencies = (["USD", "EUR"] as CurrencyCode[]).filter(
      (c) => effectiveTotals[c] > 0
    );

    return {
      totalBalanceIls: effectiveTotals.ILS,
      totalsByCurrency: effectiveTotals,
      secondaryCurrencies,
      activeVouchersCount: effectiveActiveVouchers,
      documentsCount: effectiveDocuments,
      expiringSoon,
      expiringVouchersSoon,
      expiredActive,
    };
  }, [items, todayIso, isTruncated, serverAggregates]);

  // Auto-recover if the last document under a custom category was deleted or recategorized
  const effectiveDocCategoryFilter = useMemo(() => {
    if (docCategoryFilter === "הכל") return "הכל";
    const key = docCategoryFilter.toLowerCase();
    return allDocumentCategories.some((c) => c.toLowerCase() === key)
      ? docCategoryFilter
      : "הכל";
  }, [allDocumentCategories, docCategoryFilter]);

  // Base tab-scoped items (before tag filtering), used to populate relevant tag pills
  const tabScopedItems = useMemo(() => {
    return items.filter((item) => {
      if (activeTab === "home") {
        return item.status === "active";
      }
      if (activeTab === "vouchers") {
        if (!isBalanceItem(item)) return false;
        if (voucherFilter === "used") {
          return item.status === "used";
        }
        if (item.status === "used" || item.status === "archived") {
          return false;
        }
        if (voucherFilter !== "all" && item.itemType !== voucherFilter) {
          return false;
        }
        return true;
      }
      if (item.itemType !== "document") return false;
      if (
        effectiveDocCategoryFilter !== "הכל" &&
        item.metadata.documentCategory.toLowerCase() !==
          effectiveDocCategoryFilter.toLowerCase()
      ) {
        return false;
      }
      return true;
    });
  }, [items, activeTab, voucherFilter, effectiveDocCategoryFilter]);

  const tabScopedTags = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const item of tabScopedItems) {
      for (const tag of item.tags) {
        const key = tag.toLowerCase();
        const prev = counts.get(key);
        if (prev) prev.count += 1;
        else counts.set(key, { label: tag, count: 1 });
      }
    }
    if (activeTagFilter && !counts.has(activeTagFilter.toLowerCase())) {
      counts.set(activeTagFilter.toLowerCase(), {
        label: activeTagFilter,
        count: 0,
      });
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "he"))
      .map((entry) => entry.label);
  }, [tabScopedItems, activeTagFilter]);

  const effectiveSortBy: VaultSortOption =
    activeTab === "documents" && !searchQuery && sortBy === "balance_desc"
      ? "newest"
      : sortBy;

  // Filtered & sorted list based on active navigation tab, sub-filters, tag filter, and global search
  const visibleItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const tagFilterKey = activeTagFilter?.toLowerCase() ?? null;
    const pool = query ? items : tabScopedItems;

    const filtered = pool.filter((item) => {
      if (
        tagFilterKey &&
        !item.tags.some((t) => t.toLowerCase() === tagFilterKey)
      ) {
        return false;
      }

      if (!query) return true;

      const extraFields =
        item.itemType === "document"
          ? [
              item.metadata.documentCategory,
              item.metadata.ownerName ?? "",
              item.metadata.referenceNumber ?? "",
            ]
          : item.itemType === "store_credit"
            ? [
                item.metadata.cardCode ?? "",
                item.metadata.branch ?? "",
                item.metadata.receiptNumber ?? "",
              ]
            : [item.metadata.cardCode ?? ""];

      const searchable = [
        item.title,
        item.merchantOrIssuer,
        item.notes ?? "",
        ...item.tags,
        ...extraFields,
      ]
        .join(" ")
        .toLowerCase();

      return searchable.includes(query);
    });

    return sortVaultItems(filtered, effectiveSortBy);
  }, [items, tabScopedItems, activeTagFilter, searchQuery, effectiveSortBy]);

  return {
    allDocumentCategories,
    allTags,
    summary,
    effectiveDocCategoryFilter,
    tabScopedItems,
    tabScopedTags,
    effectiveSortBy,
    visibleItems,
  };
}
