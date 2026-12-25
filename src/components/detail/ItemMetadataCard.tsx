"use client";

import { CalendarPlus, Clock, ExternalLink, Tag } from "lucide-react";
import {
  buildSafeIcsFileName,
  downloadIcsFile,
  generateVaultItemIcs,
} from "@/lib/ics-calendar";
import { formatHebrewDate, type VaultItem } from "@/types/vault";

export interface ItemMetadataCardProps {
  item: VaultItem;
  isUsed: boolean;
  isExpired: boolean;
  daysLeft: number | null;
  redeemUrl?: string;
  onSelectTag?: (tag: string) => void;
  onClose: () => void;
  onNotify: (message: string) => void;
}

export function ItemMetadataCard({
  item,
  isUsed,
  isExpired,
  daysLeft,
  redeemUrl,
  onSelectTag,
  onClose,
  onNotify,
}: ItemMetadataCardProps) {
  return (
    <div className="divide-y divide-hairline/70 overflow-hidden rounded-card border border-hairline/80 bg-card-solid shadow-card">
      {/* Row 1: Expiry Date + Inline Apple Calendar Reminder */}
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-caption font-medium text-ink-muted">
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span>תאריך תפוגה</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium text-ink">
            {item.expiresAt ? (
              <>
                <span>{formatHebrewDate(item.expiresAt)}</span>
                {!isUsed && isExpired && (
                  <span className="rounded-full bg-danger-soft px-2 py-0.5 text-caption font-semibold text-danger">
                    פג תוקף
                  </span>
                )}
                {!isUsed && !isExpired && daysLeft === 0 && (
                  <span className="rounded-full bg-warning-soft px-2 py-0.5 text-caption font-semibold text-warning">
                    פג תוקף היום
                  </span>
                )}
                {!isUsed &&
                  !isExpired &&
                  daysLeft !== null &&
                  daysLeft > 0 && (
                    <span className="text-xs font-normal text-ink-muted">
                      בעוד {daysLeft} ימים
                    </span>
                  )}
              </>
            ) : (
              <span className="text-ink-secondary">ללא תפוגה</span>
            )}
          </div>
        </div>

        {item.expiresAt && !isUsed && !isExpired && (
          <button
            id="add-calendar-reminder-button"
            type="button"
            onClick={() => {
              const ics = generateVaultItemIcs(item);
              if (!ics) return;
              downloadIcsFile(
                ics,
                buildSafeIcsFileName(
                  `${item.merchantOrIssuer}-${item.expiresAt}`
                )
              );
              onNotify("קובץ תזכורת ליומן הורד (תזכורות 14 ו-3 ימים לפני)");
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-soft px-3 py-1.5 text-caption font-semibold text-brand-text transition-colors duration-fast ease-house hover:bg-brand-solid hover:text-white active:scale-95"
          >
            <CalendarPlus className="h-3.5 w-3.5 shrink-0" />
            <span>תזכורת ליומן</span>
          </button>
        )}
      </div>

      {/* Row 2: Type-Specific Context (Category/Owner OR Branch/Receipt OR Added By) */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
        <span className="shrink-0 text-xs font-medium text-ink-muted">
          {item.itemType === "document"
            ? "קטגוריה / שיוך"
            : item.itemType === "store_credit"
              ? "סניף / קבלה"
              : "נוסף על ידי"}
        </span>
        <div className="min-w-0 text-left font-medium text-ink">
          {item.itemType === "document" ? (
            <span className="break-words">
              {item.metadata.documentCategory}
              {item.metadata.ownerName && ` · ${item.metadata.ownerName}`}
            </span>
          ) : item.itemType === "store_credit" ? (
            <div>
              <span className="break-words">
                {item.metadata.branch || "לא צוין"}
              </span>
              {item.metadata.receiptNumber && (
                <span
                  dir="ltr"
                  className="block break-all font-mono text-xs text-ink-muted"
                >
                  {item.metadata.receiptNumber}
                </span>
              )}
            </div>
          ) : (
            <span className="break-words">{item.createdByName}</span>
          )}
        </div>
      </div>

      {/* Row 3: Redeem URL for Gift Cards (validated http/https only) */}
      {redeemUrl && (
        <a
          href={redeemUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between px-4 py-3 text-sm font-semibold text-brand-text transition-colors duration-fast ease-house hover:bg-brand-soft/45"
        >
          <span>מעבר לאתר המימוש</span>
          <ExternalLink className="h-4 w-4 shrink-0" />
        </a>
      )}

      {/* Row 4: Notes */}
      {item.notes && (
        <div className="px-4 py-3 text-sm leading-relaxed text-ink-secondary">
          <div className="mb-1 text-caption font-medium text-ink-muted">
            הערות
          </div>
          <p className="whitespace-pre-wrap break-words text-sm">
            {item.notes}
          </p>
        </div>
      )}

      {/* Row 5: Tags */}
      {item.tags.length > 0 && (
        <div id="detail-sheet-tags" className="px-4 py-3">
          <div className="mb-2 flex items-center gap-1.5 text-caption font-medium text-ink-muted">
            <Tag className="h-3 w-3" />
            <span>תגיות</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {item.tags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => {
                  onSelectTag?.(tag);
                  onClose();
                }}
                className="inline-flex items-center rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand-text transition-colors duration-fast ease-house hover:bg-brand-solid hover:text-white"
              >
                #{tag}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
