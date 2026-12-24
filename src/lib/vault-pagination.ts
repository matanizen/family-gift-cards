import type { CurrencyCode, VaultItem } from "@/types/vault";

/**
 * Default page size for SSR and incremental client pagination.
 * Kept well below Supabase/PostgREST's 1,000-row ceiling so vaults with
 * >1,000 items never silently truncate and initial mobile loads stay fast.
 */
export const DEFAULT_VAULT_PAGE_SIZE = 250;
export const MAX_VAULT_PAGE_SIZE = 500;
export const INITIAL_VISIBLE_WINDOW_SIZE = 80;
export const VISIBLE_WINDOW_INCREMENT = 80;
export const SNAPSHOT_DEBOUNCE_MS = 800;

export interface VaultAggregatesSnapshot {
  totalCount: number;
  activeVouchersCount: number;
  documentsCount: number;
  totalsByCurrency: Record<CurrencyCode, number>;
  e2eeCount: number;
}

export interface VaultItemsPageResult {
  items: VaultItem[];
  totalCount: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  truncated: boolean;
}

export function clampVaultPageLimit(
  requestedLimit?: number,
  fallback = DEFAULT_VAULT_PAGE_SIZE
): number {
  if (typeof requestedLimit !== "number" || !Number.isFinite(requestedLimit)) {
    return fallback;
  }
  return Math.max(1, Math.min(Math.floor(requestedLimit), MAX_VAULT_PAGE_SIZE));
}

export function buildVaultPageResult(
  items: VaultItem[],
  exactTotalCount: number | null | undefined,
  offset: number,
  limit: number
): VaultItemsPageResult {
  const safeOffset = Math.max(0, Math.floor(offset));
  const safeTotal =
    typeof exactTotalCount === "number" && Number.isFinite(exactTotalCount)
      ? Math.max(exactTotalCount, safeOffset + items.length)
      : safeOffset + items.length;
  const hasMore = safeOffset + items.length < safeTotal;
  const truncated = items.length < safeTotal;

  return {
    items,
    totalCount: safeTotal,
    offset: safeOffset,
    limit,
    hasMore,
    truncated,
  };
}

/**
 * Merges a newly fetched page of vault items into the existing list without
 * duplicate IDs, refreshing any item that already existed in place while
 * appending genuinely new items in server order.
 */
export function mergePaginatedVaultItems(
  existing: VaultItem[],
  incoming: VaultItem[]
): VaultItem[] {
  if (incoming.length === 0) return existing;
  const incomingById = new Map<string, VaultItem>();
  for (const item of incoming) {
    incomingById.set(item.id, item);
  }

  const seen = new Set<string>();
  const merged: VaultItem[] = existing.map((item) => {
    seen.add(item.id);
    return incomingById.get(item.id) ?? item;
  });

  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }

  return merged;
}

export type RealtimeVaultPatch =
  | { eventType: "DELETE"; itemId: string }
  | { eventType: "INSERT" | "UPDATE"; item: VaultItem };

/**
 * Applies a single-item Realtime mutation directly to the in-memory list
 * without triggering a full-vault reload (`router.refresh()`).
 */
export function applyRealtimeVaultPatch(
  existing: VaultItem[],
  patch: RealtimeVaultPatch
): { items: VaultItem[]; countDelta: number } {
  if (patch.eventType === "DELETE") {
    const next = existing.filter((item) => item.id !== patch.itemId);
    const removed = next.length !== existing.length;
    return { items: next, countDelta: removed ? -1 : 0 };
  }

  const idx = existing.findIndex((item) => item.id === patch.item.id);
  if (idx >= 0) {
    const next = existing.slice();
    next[idx] = patch.item;
    return { items: next, countDelta: 0 };
  }

  return {
    items: [patch.item, ...existing],
    countDelta: 1,
  };
}

/**
 * Paginates across an arbitrary page fetcher until all items (even >1,000)
 * have been collected, enforcing a safety cap on total pages to prevent
 * runaway loops on corrupted backends.
 */
export async function collectAllPaginatedItems<T>(params: {
  pageSize?: number;
  maxPages?: number;
  fetchPage: (
    offset: number,
    limit: number
  ) => Promise<{ items: T[]; hasMore: boolean }>;
}): Promise<{ items: T[]; pagesFetched: number }> {
  const pageSize = clampVaultPageLimit(params.pageSize, MAX_VAULT_PAGE_SIZE);
  const maxPages = Math.max(1, Math.min(params.maxPages ?? 50, 200));

  const collected: T[] = [];
  let pagesFetched = 0;
  let offset = 0;

  for (let pageIdx = 0; pageIdx < maxPages; pageIdx += 1) {
    const res = await params.fetchPage(offset, pageSize);
    pagesFetched += 1;
    collected.push(...res.items);
    if (!res.hasMore || res.items.length === 0) {
      break;
    }
    offset += res.items.length;
  }

  return { items: collected, pagesFetched };
}

export interface DebouncedController {
  schedule: (fn: () => void) => void;
  flush: () => void;
  cancel: () => void;
  hasPending: () => boolean;
}

/**
 * Lightweight debounced task controller with explicit `.flush()` support
 * (used for coalescing rapid IndexedDB offline snapshot writes and flushing
 * immediately when the tab hides or unmounts).
 */
export function createDebouncedController(delayMs: number): DebouncedController {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingFn: (() => void) | null = null;

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    pendingFn = null;
  };

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    const fn = pendingFn;
    pendingFn = null;
    if (fn) fn();
  };

  const schedule = (fn: () => void) => {
    pendingFn = fn;
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      const run = pendingFn;
      pendingFn = null;
      if (run) run();
    }, Math.max(0, delayMs));
  };

  return {
    schedule,
    flush,
    cancel,
    hasPending: () => pendingFn !== null,
  };
}
