"use client";

import { Plus, SearchX, X } from "lucide-react";

export interface VaultEmptyStateProps {
  totalItemsCount: number;
  searchQuery: string;
  activeTagFilter: string | null;
  onClearSearch: () => void;
  onClearTagFilter: () => void;
  onAddNew: () => void;
}

export function VaultEmptyState({
  totalItemsCount,
  searchQuery,
  activeTagFilter,
  onClearSearch,
  onClearTagFilter,
  onAddNew,
}: VaultEmptyStateProps) {
  return (
    <div className="surface-card rounded-sheet px-6 py-12 text-center">
      <div
        aria-hidden="true"
        className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-subtle text-ink-muted"
      >
        <SearchX className="h-6 w-6" />
      </div>
      <p className="text-sm font-semibold text-ink">
        {totalItemsCount === 0 ? (
          "הכספת המשפחתית עדיין ריקה"
        ) : searchQuery ? (
          <>
            לא נמצאו תוצאות עבור ״<bdi>{searchQuery}</bdi>״
          </>
        ) : (
          "לא נמצאו פריטים להצגה"
        )}
      </p>
      <p className="mt-1 text-xs text-ink-muted">
        {totalItemsCount === 0
          ? "הוסף את השובר, הזיכוי או המסמך הראשון — אפשר גם לסרוק ישירות מתמונה!"
          : searchQuery
            ? "בדוק את האיות, נקה את החיפוש או הוסף פריט חדש לכספת המשפחתית."
            : "נסה לשנות את הסינון או הוסף פריט חדש לכספת המשפחתית."}
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        {searchQuery && (
          <button
            id="empty-clear-search"
            type="button"
            onClick={onClearSearch}
            className="control-pill inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-ink-secondary transition-transform duration-fast ease-house hover:text-ink active:scale-95"
          >
            <X className="h-3.5 w-3.5" />
            נקה חיפוש
          </button>
        )}
        {activeTagFilter && (
          <button
            id="empty-clear-tag"
            type="button"
            onClick={onClearTagFilter}
            className="control-pill inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-ink-secondary transition-transform duration-fast ease-house hover:text-ink active:scale-95"
          >
            <X className="h-3.5 w-3.5" />
            נקה סינון תגית
          </button>
        )}
        <button
          id="empty-add-item-button"
          type="button"
          onClick={onAddNew}
          className="pill-active inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition-transform duration-fast ease-house active:scale-95"
        >
          <Plus className="h-4 w-4" />
          הוסף פריט חדש
        </button>
      </div>
    </div>
  );
}
