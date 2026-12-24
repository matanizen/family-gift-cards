"use server";

import { z } from "zod";
import {
  HOUSEHOLD_MISMATCH_ERROR,
  getAuthorizedFamilyMember,
  isExpectedHouseholdMatch,
} from "@/lib/auth";
import { resolveHouseholdDek } from "@/lib/crypto/household-dek";
import {
  DEFAULT_VAULT_PAGE_SIZE,
  MAX_VAULT_PAGE_SIZE,
  collectAllPaginatedItems,
} from "@/lib/vault-pagination";
import {
  getHouseholdVaultAggregates,
  getVaultItemById,
  listVaultItemsPage,
} from "@/lib/vault-repository";
import type { VaultItem } from "@/types/vault";

const loadPageSchema = z.object({
  offset: z.number().int().min(0).max(50_000),
  limit: z.number().int().min(1).max(MAX_VAULT_PAGE_SIZE).optional(),
  expectedHouseholdId: z.string().uuid().optional(),
});

const singleItemSchema = z.object({
  itemId: z.string().uuid(),
  expectedHouseholdId: z.string().uuid().optional(),
});

const searchSchema = z.object({
  query: z.string().trim().min(1).max(120),
  expectedHouseholdId: z.string().uuid().optional(),
});

/**
 * Loads the next paginated slice of vault items for the active household.
 */
export async function loadMoreVaultItemsAction(input: {
  offset: number;
  limit?: number;
  expectedHouseholdId?: string;
}): Promise<{
  items?: VaultItem[];
  totalCount?: number;
  hasMore?: boolean;
  truncated?: boolean;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "יש להתחבר כדי לטעון פריטים נוספים." };
  }

  const parsed = loadPageSchema.safeParse(input);
  if (!parsed.success) {
    return { error: "בקשת הטעינה אינה תקינה." };
  }

  if (
    !isExpectedHouseholdMatch(
      auth.member.householdId,
      parsed.data.expectedHouseholdId
    )
  ) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  try {
    const dek = await resolveHouseholdDek({
      householdId: auth.member.householdId,
      wrappedDek: auth.wrappedDek,
      createIfMissing: false,
    });
    const page = await listVaultItemsPage(auth.member.householdId, dek, {
      offset: parsed.data.offset,
      limit: parsed.data.limit ?? DEFAULT_VAULT_PAGE_SIZE,
    });
    return {
      items: page.items,
      totalCount: page.totalCount,
      hasMore: page.hasMore,
      truncated: page.truncated,
    };
  } catch {
    return { error: "טעינת פריטים נוספים נכשלה. נסה שוב." };
  }
}

/**
 * Fetches a single vault item by ID (with attachments & envelope decryption)
 * for targeted Realtime `INSERT`/`UPDATE` sync without reloading the full vault.
 */
export async function fetchSingleVaultItemAction(input: {
  itemId: string;
  expectedHouseholdId?: string;
}): Promise<{
  item?: VaultItem | null;
  aggregates?: Awaited<ReturnType<typeof getHouseholdVaultAggregates>>;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "יש להתחבר כדי לסנכרן פריט." };
  }

  const parsed = singleItemSchema.safeParse(input);
  if (!parsed.success) {
    return { error: "מזהה הפריט אינו תקין." };
  }

  if (
    !isExpectedHouseholdMatch(
      auth.member.householdId,
      parsed.data.expectedHouseholdId
    )
  ) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  try {
    const dek = await resolveHouseholdDek({
      householdId: auth.member.householdId,
      wrappedDek: auth.wrappedDek,
      createIfMissing: false,
    });
    const [item, aggregates] = await Promise.all([
      getVaultItemById(auth.member.householdId, parsed.data.itemId, dek),
      getHouseholdVaultAggregates(auth.member.householdId),
    ]);
    return { item, aggregates };
  } catch {
    return { error: "סנכרון הפריט נכשל." };
  }
}

/**
 * Paginates across ALL items in the household (even >1,000) so backup export
 * (CSV/JSON) never silently drops older items.
 */
export async function exportAllVaultItemsAction(input?: {
  expectedHouseholdId?: string;
}): Promise<{
  items?: VaultItem[];
  totalCount?: number;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "יש להתחבר כדי לייצא את הכספת." };
  }
  if (
    !isExpectedHouseholdMatch(
      auth.member.householdId,
      input?.expectedHouseholdId
    )
  ) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  try {
    const dek = await resolveHouseholdDek({
      householdId: auth.member.householdId,
      wrappedDek: auth.wrappedDek,
      createIfMissing: false,
    });

    const collected = await collectAllPaginatedItems({
      pageSize: MAX_VAULT_PAGE_SIZE,
      maxPages: 40, // Up to 20,000 items
      fetchPage: async (offset, limit) => {
        const page = await listVaultItemsPage(auth.member.householdId, dek, {
          offset,
          limit,
        });
        return { items: page.items, hasMore: page.hasMore };
      },
    });

    return {
      items: collected.items,
      totalCount: collected.items.length,
    };
  } catch {
    return { error: "ייצוא כל פריטי הכספת נכשל. נסה שוב." };
  }
}

/**
 * Full-vault server-side search for standard-mode vaults when only a subset of
 * pages is currently loaded in the browser, ensuring search finds items even
 * beyond row 1,000 (including decrypted voucher codes & notes).
 */
export async function searchFullVaultAction(input: {
  query: string;
  expectedHouseholdId?: string;
}): Promise<{
  items?: VaultItem[];
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "יש להתחבר כדי לחפש בכספת." };
  }

  const parsed = searchSchema.safeParse(input);
  if (!parsed.success) {
    return { items: [] };
  }

  if (
    !isExpectedHouseholdMatch(
      auth.member.householdId,
      parsed.data.expectedHouseholdId
    )
  ) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  // Zero-Knowledge E2EE payloads cannot be searched server-side
  if (auth.member.encryptionMode === "e2ee") {
    return { items: [] };
  }

  try {
    const dek = await resolveHouseholdDek({
      householdId: auth.member.householdId,
      wrappedDek: auth.wrappedDek,
      createIfMissing: false,
    });

    const needle = parsed.data.query.toLowerCase();
    const matches: VaultItem[] = [];
    const maxMatches = 150;

    await collectAllPaginatedItems({
      pageSize: MAX_VAULT_PAGE_SIZE,
      maxPages: 40,
      fetchPage: async (offset, limit) => {
        if (matches.length >= maxMatches) {
          return { items: [], hasMore: false };
        }
        const page = await listVaultItemsPage(auth.member.householdId, dek, {
          offset,
          limit,
        });
        for (const item of page.items) {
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

          const haystack = [
            item.title,
            item.merchantOrIssuer,
            item.notes ?? "",
            ...item.tags,
            ...extraFields,
          ]
            .join(" ")
            .toLowerCase();

          if (haystack.includes(needle)) {
            matches.push(item);
            if (matches.length >= maxMatches) break;
          }
        }
        return {
          items: page.items,
          hasMore: page.hasMore && matches.length < maxMatches,
        };
      },
    });

    return { items: matches };
  } catch {
    return { error: "החיפוש המלא בכספת נכשל. נסה שוב." };
  }
}
