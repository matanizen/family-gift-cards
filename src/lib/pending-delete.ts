/**
 * Deferred (undoable) deletion bookkeeping.
 *
 * Deleting an item does NOT call the server immediately. The item is removed
 * from local state and parked here for {@link UNDO_DELETE_WINDOW_MS}; only
 * when the window expires (or the toast is dismissed) is the entry taken for
 * commit and the real server delete issued. Undo simply drops the entry and
 * restores the exact parked object — same id, balance, attachments and E2EE
 * payload, because nothing ever left the server.
 */

export const UNDO_DELETE_WINDOW_MS = 6_000;

export interface PendingDeletion<T> {
  item: T;
  /** Index the item occupied when deleted, for exact-position restore. */
  index: number;
  /** Household the item belonged to at delete time (commit must target it). */
  householdId?: string;
}

export class PendingDeletionQueue<T extends { id: string }> {
  private entries = new Map<string, PendingDeletion<T>>();

  /**
   * Park an item for deferred deletion. Returns null when the item is
   * already pending (double-tap / duplicate delete is a no-op).
   */
  begin(
    item: T,
    index: number,
    householdId?: string
  ): PendingDeletion<T> | null {
    if (this.entries.has(item.id)) return null;
    const entry: PendingDeletion<T> = { item, index, householdId };
    this.entries.set(item.id, entry);
    return entry;
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  get size(): number {
    return this.entries.size;
  }

  ids(): ReadonlySet<string> {
    return new Set(this.entries.keys());
  }

  /**
   * Undo a pending deletion: removes and returns the entry so the caller can
   * restore the exact item. Returns null if it already expired/committed —
   * undo after expiry must never resurrect a finally-deleted item.
   */
  undo(id: string): PendingDeletion<T> | null {
    const entry = this.entries.get(id);
    if (!entry) return null;
    this.entries.delete(id);
    return entry;
  }

  /**
   * Take an entry for final commit (window expiry or toast dismissal).
   * Exactly-once: a second call, or an undo racing the commit, gets null.
   */
  takeForCommit(id: string): PendingDeletion<T> | null {
    const entry = this.entries.get(id);
    if (!entry) return null;
    this.entries.delete(id);
    return entry;
  }

  /** All pending entries (e.g. to flush on pagehide), clearing the queue. */
  drainAll(): PendingDeletion<T>[] {
    const all = [...this.entries.values()];
    this.entries.clear();
    return all;
  }
}

/**
 * Strip pending-deleted items from an incoming list (realtime refresh,
 * E2EE decrypt pass, offline snapshot). Without this, a refresh during the
 * undo window would resurrect the item, since it still exists server-side
 * until commit.
 */
export function filterPendingDeletions<T extends { id: string }>(
  items: T[],
  pendingIds: ReadonlySet<string>
): T[] {
  if (pendingIds.size === 0) return items;
  return items.filter((item) => !pendingIds.has(item.id));
}

/**
 * Restore a parked item at its original position (clamped to the current
 * list). No-op if the item is already present (e.g. a refresh raced the
 * undo), so restore can never duplicate it.
 */
export function restorePendingDeletion<T extends { id: string }>(
  items: T[],
  entry: PendingDeletion<T>
): T[] {
  if (items.some((item) => item.id === entry.item.id)) return items;
  const copy = [...items];
  copy.splice(Math.min(Math.max(entry.index, 0), copy.length), 0, entry.item);
  return copy;
}
