import { isBalanceItem, type VaultItem } from "@/types/vault";

export type VaultSortOption =
  | "newest"
  | "expiry_asc"
  | "balance_desc"
  | "title_asc";

export interface VaultSortOptionMeta {
  id: VaultSortOption;
  label: string;
  vouchersOnly?: boolean;
}

export const VAULT_SORT_OPTIONS: readonly VaultSortOptionMeta[] = [
  { id: "newest", label: "נוספו לאחרונה" },
  { id: "expiry_asc", label: "תפוגה קרובה ביותר" },
  { id: "balance_desc", label: "יתרה גבוהה לנמוכה", vouchersOnly: true },
  { id: "title_asc", label: "לפי שם (א-ת)" },
];

const hebrewCollator = new Intl.Collator("he", {
  sensitivity: "base",
  numeric: true,
});

function compareTitle(a: VaultItem, b: VaultItem): number {
  const titleCmp = hebrewCollator.compare(a.title, b.title);
  if (titleCmp !== 0) return titleCmp;
  return hebrewCollator.compare(a.merchantOrIssuer, b.merchantOrIssuer);
}

/**
 * Pure, deterministic sort for visible vault items.
 * - "newest": preserves the vault's default recency order (newly added first).
 * - "expiry_asc": soonest expiration dates first; items without expiresAt last.
 * - "balance_desc": highest remaining balance first; documents last.
 * - "title_asc": Hebrew-aware natural alphabetical order.
 */
export function sortVaultItems(
  items: VaultItem[],
  sortBy: VaultSortOption
): VaultItem[] {
  if (sortBy === "newest" || items.length <= 1) {
    return items;
  }

  const copy = [...items];

  if (sortBy === "expiry_asc") {
    copy.sort((a, b) => {
      const aExp = a.expiresAt ?? "";
      const bExp = b.expiresAt ?? "";
      if (aExp && !bExp) return -1;
      if (!aExp && bExp) return 1;
      if (aExp !== bExp) return aExp.localeCompare(bExp);
      return compareTitle(a, b);
    });
    return copy;
  }

  if (sortBy === "balance_desc") {
    copy.sort((a, b) => {
      const aBal = isBalanceItem(a) ? a.metadata.remainingBalance : -1;
      const bBal = isBalanceItem(b) ? b.metadata.remainingBalance : -1;
      if (aBal !== bBal) return bBal - aBal;
      return compareTitle(a, b);
    });
    return copy;
  }

  copy.sort(compareTitle);
  return copy;
}
