import { z } from "zod";
import { sortVaultItems, type VaultSortOption } from "@/lib/vault-sort";
import {
  isBalanceItem,
  isSafeHttpUrl,
  type BalanceHistoryEntry,
  type CurrencyCode,
  type VaultItem,
  type VaultItemStatus,
  type VaultItemType,
} from "@/types/vault";

export const MCP_BRIDGE_EXPIRING_SOON_DAYS = 30;
const MAX_SUMMARY_ALERT_ITEMS = 10;

export interface McpRedactedAttachment {
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
}

/**
 * Redacted balance-history entry — omits free-text `note` so pasted codes/PINs
 * or untrusted prompt-injection text never flow to an external LLM.
 */
export type McpRedactedBalanceHistoryEntry = Omit<BalanceHistoryEntry, "note">;

export interface McpRedactedVaultItem {
  id: string;
  itemType: VaultItemType;
  title: string;
  merchantOrIssuer: string;
  status: VaultItemStatus;
  expiresAt: string | null;
  daysUntilExpiry: number | null;
  isExpired: boolean;
  isExpiringSoon: boolean;
  tags: string[];
  hasNotes: boolean;
  createdByName: string;
  createdAt: string;
  updatedAt: string | null;
  attachmentCount: number;
  isE2ee: boolean;
  // Balance fields (present for gift_card & store_credit)
  originalAmount?: number;
  remainingBalance?: number;
  currency?: CurrencyCode;
  hasCardCode?: boolean;
  hasPinCode?: boolean;
  hasRedeemUrl?: boolean;
  redeemDomain?: string | null;
  branch?: string | null;
  lastBalanceCheckAt?: string | null;
  // Document fields (present for document)
  documentCategory?: string;
  ownerName?: string | null;
  hasReferenceNumber?: boolean;
  referenceHint?: string | null;
  // Detail-only fields (populated on GET /api/mcp-bridge/items/:id)
  attachments?: McpRedactedAttachment[];
  balanceHistory?: McpRedactedBalanceHistoryEntry[];
}

export interface McpVaultSummaryPayload {
  asOfDate: string;
  household: {
    name: string;
    encryptionMode: "standard" | "e2ee";
  };
  totalInVault: number;
  truncated: boolean;
  counts: {
    total: number;
    active: number;
    activeVouchers: number;
    activeGiftCards: number;
    activeStoreCredits: number;
    documents: number;
    used: number;
    expiredStatus: number;
    archived: number;
    expiredActive: number;
    expiringSoon30Days: number;
    e2eeProtected: number;
  };
  balancesByCurrency: Partial<Record<CurrencyCode, number>>;
  documentCategories: string[];
  topTags: string[];
  expiringSoon: McpRedactedVaultItem[];
  expiredActive: McpRedactedVaultItem[];
}

export const mcpSearchQuerySchema = z.object({
  q: z.string().trim().max(120).optional().default(""),
  type: z
    .enum(["all", "gift_card", "store_credit", "document"])
    .optional()
    .default("all"),
  status: z
    .enum(["active", "used", "expired", "archived", "all"])
    .optional()
    .default("active"),
  category: z.string().trim().max(80).optional().default(""),
  tag: z.string().trim().max(60).optional().default(""),
  expiringWithinDays: z.coerce
    .number()
    .int()
    .min(1)
    .max(365)
    .optional(),
  sort: z
    .enum(["newest", "expiry_asc", "balance_desc", "title_asc"])
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export type McpSearchQuery = z.infer<typeof mcpSearchQuerySchema>;

/**
 * Returns today's YYYY-MM-DD calendar date in Asia/Jerusalem (handles Israel DST).
 */
export function getIsraelTodayIso(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const year = parts.find((p) => p.type === "year")?.value ?? "2026";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

export function computeDaysUntilExpiry(
  expiresAt: string | null | undefined,
  asOfDate: string
): number | null {
  if (!expiresAt || !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) return null;
  const targetMs = Date.parse(`${expiresAt}T00:00:00Z`);
  const baseMs = Date.parse(`${asOfDate}T00:00:00Z`);
  if (!Number.isFinite(targetMs) || !Number.isFinite(baseMs)) return null;
  return Math.round((targetMs - baseMs) / 86_400_000);
}

function maskReferenceTail(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length < 4) return null;
  return `••••${trimmed.slice(-4)}`;
}

/**
 * Extracts only the hostname from a safe HTTP(S) redeem URL, stripping all path
 * segments, query parameters (`?code=...`), and fragments so URL-embedded
 * voucher tokens can never leak to an LLM.
 */
function extractRedeemDomain(rawUrl: string | undefined): string | null {
  if (!isSafeHttpUrl(rawUrl)) return null;
  try {
    return new URL(rawUrl!.trim()).hostname || null;
  } catch {
    return null;
  }
}

/**
 * Strictly redacts a VaultItem for external MCP / LLM consumption.
 * NEVER exposes `cardCode`, `pinCode`, `receiptNumber`, full `referenceNumber`,
 * `redeemUrl` paths/queries, free-text `notes`, `balanceHistory[].note`,
 * private Storage paths, signed URLs, or E2EE metadata/ciphertexts.
 */
export function redactVaultItemForMcp(
  item: VaultItem,
  asOfDate: string,
  options: { includeDetail?: boolean } = {}
): McpRedactedVaultItem {
  const isE2ee = Boolean(item.isE2ee);

  // Zero-knowledge E2EE items return strictly opaque placeholders — no filenames,
  // expiry dates, notes, or member attribution leak through the bridge.
  if (isE2ee) {
    const opaque: McpRedactedVaultItem = {
      id: item.id,
      itemType: item.itemType,
      title: "פריט מוצפן מקצה לקצה (E2EE)",
      merchantOrIssuer: "מוצפן",
      status: item.status,
      expiresAt: null,
      daysUntilExpiry: null,
      isExpired: false,
      isExpiringSoon: false,
      tags: [],
      hasNotes: false,
      createdByName: "מוצפן",
      createdAt: item.createdAt,
      updatedAt: item.updatedAt ?? null,
      attachmentCount: 0,
      isE2ee: true,
    };
    if (options.includeDetail) {
      opaque.attachments = [];
    }
    return opaque;
  }

  const daysUntilExpiry = computeDaysUntilExpiry(item.expiresAt, asOfDate);
  const isExpired =
    item.status === "active" && daysUntilExpiry !== null && daysUntilExpiry < 0;
  const isExpiringSoon =
    item.status === "active" &&
    daysUntilExpiry !== null &&
    daysUntilExpiry >= 0 &&
    daysUntilExpiry <= MCP_BRIDGE_EXPIRING_SOON_DAYS;

  const base: McpRedactedVaultItem = {
    id: item.id,
    itemType: item.itemType,
    title: item.title,
    merchantOrIssuer: item.merchantOrIssuer,
    status: item.status,
    expiresAt: item.expiresAt,
    daysUntilExpiry,
    isExpired,
    isExpiringSoon,
    tags: item.tags,
    hasNotes: Boolean(item.notes?.trim()),
    createdByName: item.createdByName,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt ?? null,
    attachmentCount: item.attachments.length,
    isE2ee: false,
  };

  if (options.includeDetail) {
    base.attachments = item.attachments.map((att) => ({
      fileName: att.fileName,
      mimeType: att.mimeType,
      fileSizeBytes: att.fileSizeBytes,
    }));
  }

  if (isBalanceItem(item)) {
    const redeemDomain =
      item.itemType === "gift_card"
        ? extractRedeemDomain(item.metadata.redeemUrl)
        : null;
    base.originalAmount = item.metadata.originalAmount;
    base.remainingBalance = item.metadata.remainingBalance;
    base.currency = item.metadata.currency;
    base.hasCardCode = Boolean(item.metadata.cardCode?.trim());
    base.hasPinCode =
      item.itemType === "gift_card"
        ? Boolean(item.metadata.pinCode?.trim())
        : false;
    base.hasRedeemUrl = Boolean(redeemDomain);
    base.redeemDomain = redeemDomain;
    base.branch =
      item.itemType === "store_credit"
        ? (item.metadata.branch?.trim() || null)
        : null;
    base.lastBalanceCheckAt = item.metadata.lastBalanceCheckAt ?? null;
    if (options.includeDetail && item.metadata.balanceHistory) {
      base.balanceHistory = item.metadata.balanceHistory.map(
        ({ id, timestamp, type, previousBalance, newBalance, delta, actorName }) => ({
          id,
          timestamp,
          type,
          previousBalance,
          newBalance,
          delta,
          ...(actorName ? { actorName } : {}),
        })
      );
    }
    return base;
  }

  base.documentCategory = item.metadata.documentCategory;
  base.ownerName = item.metadata.ownerName?.trim() || null;
  base.hasReferenceNumber = Boolean(item.metadata.referenceNumber?.trim());
  base.referenceHint = maskReferenceTail(item.metadata.referenceNumber);
  return base;
}

/**
 * Computes high-level redacted summary statistics for GET /api/mcp-bridge/summary.
 */
export function buildMcpVaultSummary(
  items: VaultItem[],
  householdName: string,
  encryptionMode: "standard" | "e2ee",
  asOfDate: string,
  totalInVault: number = items.length
): McpVaultSummaryPayload {
  const balancesByCurrency: Partial<Record<CurrencyCode, number>> = {};
  const categorySet = new Set<string>();
  const tagFrequency = new Map<string, number>();

  let active = 0;
  let activeGiftCards = 0;
  let activeStoreCredits = 0;
  let documents = 0;
  let used = 0;
  let expiredStatus = 0;
  let archived = 0;
  let e2eeProtected = 0;

  const expiringSoonRaw: { item: VaultItem; days: number }[] = [];
  const expiredActiveRaw: { item: VaultItem; days: number }[] = [];

  for (const item of items) {
    if (item.isE2ee) {
      e2eeProtected += 1;
    }

    if (item.status === "active") active += 1;
    else if (item.status === "used") used += 1;
    else if (item.status === "expired") expiredStatus += 1;
    else if (item.status === "archived") archived += 1;

    if (!item.isE2ee) {
      for (const tag of item.tags) {
        tagFrequency.set(tag, (tagFrequency.get(tag) ?? 0) + 1);
      }
    }

    if (isBalanceItem(item)) {
      if (item.status === "active" && !item.isE2ee) {
        if (item.itemType === "gift_card") activeGiftCards += 1;
        else activeStoreCredits += 1;

        const curr = item.metadata.currency;
        const bal = Math.max(0, Number(item.metadata.remainingBalance) || 0);
        balancesByCurrency[curr] = Number(
          ((balancesByCurrency[curr] ?? 0) + bal).toFixed(2)
        );
      }
    } else {
      if (item.status === "active") {
        documents += 1;
      }
      if (!item.isE2ee && item.metadata.documentCategory) {
        categorySet.add(item.metadata.documentCategory);
      }
    }

    if (item.status === "active" && !item.isE2ee) {
      const days = computeDaysUntilExpiry(item.expiresAt, asOfDate);
      if (days !== null) {
        if (days < 0) {
          expiredActiveRaw.push({ item, days });
        } else if (days <= MCP_BRIDGE_EXPIRING_SOON_DAYS) {
          expiringSoonRaw.push({ item, days });
        }
      }
    }
  }

  expiringSoonRaw.sort((a, b) => a.days - b.days);
  expiredActiveRaw.sort((a, b) => b.days - a.days);

  const topTags = Array.from(tagFrequency.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "he"))
    .slice(0, 15)
    .map(([tag]) => tag);

  return {
    asOfDate,
    household: {
      name: householdName,
      encryptionMode,
    },
    totalInVault: Math.max(totalInVault, items.length),
    truncated: totalInVault > items.length,
    counts: {
      total: items.length,
      active,
      activeVouchers: activeGiftCards + activeStoreCredits,
      activeGiftCards,
      activeStoreCredits,
      documents,
      used,
      expiredStatus,
      archived,
      expiredActive: expiredActiveRaw.length,
      expiringSoon30Days: expiringSoonRaw.length,
      e2eeProtected,
    },
    balancesByCurrency,
    documentCategories: Array.from(categorySet).sort((a, b) =>
      a.localeCompare(b, "he")
    ),
    topTags,
    expiringSoon: expiringSoonRaw
      .slice(0, MAX_SUMMARY_ALERT_ITEMS)
      .map(({ item }) => redactVaultItemForMcp(item, asOfDate)),
    expiredActive: expiredActiveRaw
      .slice(0, MAX_SUMMARY_ALERT_ITEMS)
      .map(({ item }) => redactVaultItemForMcp(item, asOfDate)),
  };
}

/**
 * Filters, sorts, and redacts vault items for GET /api/mcp-bridge/search.
 */
export function searchMcpVaultItems(
  items: VaultItem[],
  query: McpSearchQuery,
  asOfDate: string
): { totalMatches: number; items: McpRedactedVaultItem[] } {
  const qLower = query.q.toLowerCase();
  const catLower = query.category.toLowerCase();
  const tagLower = query.tag.toLowerCase();

  const filtered = items.filter((item) => {
    if (query.status !== "all" && item.status !== query.status) {
      return false;
    }

    if (query.type !== "all" && item.itemType !== query.type) {
      return false;
    }

    if (catLower) {
      if (item.isE2ee || isBalanceItem(item)) return false;
      if (item.metadata.documentCategory.toLowerCase() !== catLower) {
        return false;
      }
    }

    if (tagLower) {
      if (item.isE2ee) return false;
      const hasTag = item.tags.some((t) => t.toLowerCase() === tagLower);
      if (!hasTag) return false;
    }

    if (query.expiringWithinDays !== undefined) {
      if (item.isE2ee) return false;
      const days = computeDaysUntilExpiry(item.expiresAt, asOfDate);
      if (days === null || days < 0 || days > query.expiringWithinDays) {
        return false;
      }
    }

    if (qLower) {
      if (item.isE2ee) return false;
      const haystacks: string[] = [
        item.title,
        item.merchantOrIssuer,
        ...item.tags,
      ];
      if (isBalanceItem(item)) {
        if (item.itemType === "store_credit" && item.metadata.branch) {
          haystacks.push(item.metadata.branch);
        }
      } else {
        haystacks.push(item.metadata.documentCategory);
        if (item.metadata.ownerName) {
          haystacks.push(item.metadata.ownerName);
        }
      }
      const matched = haystacks.some((h) => h.toLowerCase().includes(qLower));
      if (!matched) return false;
    }

    return true;
  });

  const effectiveSort: VaultSortOption =
    query.sort ??
    (query.expiringWithinDays !== undefined ? "expiry_asc" : "newest");
  const sorted = sortVaultItems(filtered, effectiveSort);

  return {
    totalMatches: sorted.length,
    items: sorted
      .slice(0, query.limit)
      .map((item) => redactVaultItemForMcp(item, asOfDate)),
  };
}
