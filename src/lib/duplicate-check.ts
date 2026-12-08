import { isBalanceItem, type VaultItem } from "@/types/vault";

export interface DuplicateCandidateInput {
  cardCode?: string | null;
  receiptNumber?: string | null;
  referenceNumber?: string | null;
  merchantOrIssuer?: string | null;
}

export interface DuplicateMatch {
  item: VaultItem;
  reason: string;
}

/**
 * Normalizes a voucher code, receipt number, or policy reference by stripping
 * whitespace and common separators (-, _, /, .) and lowercasing so codes like
 * "BM-4829-9104-7721" and "bm482991047721" match reliably.
 */
export function normalizeMatchKey(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(/[\s\-_/.,]+/g, "").toLowerCase();
}

function normalizeMerchant(value: string | null | undefined): string {
  if (!value) return "";
  return value.trim().toLowerCase();
}

/**
 * Checks whether a draft voucher/document appears to duplicate an existing item
 * in the family vault (excluding `excludeId` when editing an existing item, and
 * ignoring archived records).
 */
export function findPotentialDuplicate(
  draft: DuplicateCandidateInput,
  existingItems: VaultItem[],
  excludeId?: string | null
): DuplicateMatch | null {
  const draftCode = normalizeMatchKey(draft.cardCode);
  const draftReceipt = normalizeMatchKey(draft.receiptNumber);
  const draftRef = normalizeMatchKey(draft.referenceNumber);
  const draftMerchant = normalizeMerchant(draft.merchantOrIssuer);

  // Require >= 4 normalized characters to avoid false positives on short numbers
  const hasCode = draftCode.length >= 4;
  const hasReceipt = draftReceipt.length >= 4;
  const hasRef = draftRef.length >= 4;

  if (!hasCode && !hasReceipt && !hasRef) {
    return null;
  }

  for (const existing of existingItems) {
    if (excludeId && existing.id === excludeId) continue;
    if (existing.status === "archived") continue;

    if (isBalanceItem(existing)) {
      if (hasCode) {
        const existingCode = normalizeMatchKey(existing.metadata.cardCode);
        if (existingCode && existingCode === draftCode) {
          return { item: existing, reason: "קוד שובר זהה" };
        }
      }

      if (hasReceipt && existing.itemType === "store_credit") {
        const existingReceipt = normalizeMatchKey(
          existing.metadata.receiptNumber
        );
        if (existingReceipt && existingReceipt === draftReceipt) {
          const sameMerchant =
            !draftMerchant ||
            normalizeMerchant(existing.merchantOrIssuer) === draftMerchant;
          if (sameMerchant || draftReceipt.length >= 6) {
            return { item: existing, reason: "מספר קבלה זהה" };
          }
        }
      }
    } else if (hasRef) {
      const existingRef = normalizeMatchKey(existing.metadata.referenceNumber);
      if (existingRef && existingRef === draftRef) {
        return { item: existing, reason: "מספר אסמכתא / פוליסה זהה" };
      }
    }
  }

  return null;
}
