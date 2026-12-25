"use client";

import { memo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  FileText,
  Gift,
  Paperclip,
  ReceiptText,
  ScanBarcode,
} from "lucide-react";
import {
  vaultCardTransitionClass,
  vaultCardTransitionName,
} from "@/lib/view-transitions";
import { cardSwipeAction, swipeOffset } from "@/lib/gestures";
import { hapticTick } from "@/lib/haptics";
import {
  VAULT_TYPE_REGISTRY,
  formatHebrewDate,
  formatMoney,
  getDaysUntilExpiry,
  isBalanceItem,
  type BalanceVaultItem,
  type VaultItem,
} from "@/types/vault";

interface VaultItemCardProps {
  item: VaultItem;
  /** Position in the visible list; drives the capped VT stagger (#71). */
  index?: number;
  todayIso: string | null;
  isCopied: boolean;
  activeTagFilter?: string | null;
  onSelect: (item: VaultItem) => void;
  onCopyCode: (itemId: string, code: string) => void;
  onSelectTag?: (tag: string) => void;
  onShowCashierCode?: (item: BalanceVaultItem) => void;
}

export const VaultItemCard = memo(function VaultItemCard({
  item,
  index = 0,
  todayIso,
  isCopied,
  activeTagFilter = null,
  onSelect,
  onCopyCode,
  onSelectTag,
  onShowCashierCode,
}: VaultItemCardProps) {
  const typeConfig = VAULT_TYPE_REGISTRY[item.itemType];
  const daysLeft = getDaysUntilExpiry(item.expiresAt, todayIso);
  const isUsedOrArchived = item.status === "used" || item.status === "archived";
  const isUndecryptableE2ee = Boolean(item.isE2ee && item.e2eePayload);

  const isExpiringSoon =
    !isUsedOrArchived && daysLeft !== null && daysLeft >= 0 && daysLeft <= 30;
  const isExpired =
    !isUsedOrArchived &&
    (item.status === "expired" || (daysLeft !== null && daysLeft < 0));

  const balanceItem = isBalanceItem(item);
  const code = balanceItem ? item.metadata.cardCode : undefined;

  const usagePercent =
    balanceItem && item.metadata.originalAmount > 0
      ? Math.min(
          100,
          Math.max(
            0,
            (item.metadata.remainingBalance / item.metadata.originalAmount) *
              100
          )
        )
      : 0;

  // Card swipe (issue #76): horizontal drag with axis lock; left =
  // cashier barcode (forward in RTL), right = copy code. Vertical
  // movement stays native scroll (touch-action: pan-y). A completed
  // swipe suppresses the click that would open the detail sheet.
  const [swipeX, setSwipeX] = useState(0);
  const [swipeDragging, setSwipeDragging] = useState(false);
  const swipeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    locked: "x" | "y" | null;
    ticked: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const swipeEnabled = Boolean(code && balanceItem && !isUsedOrArchived);

  const visibleTags = item.tags.slice(0, 2);
  const hiddenTagsCount = Math.max(0, item.tags.length - visibleTags.length);

  return (
    <article
      id={`vault-card-${item.id}`}
      // Named for list layout animation (#71): filter/sort transitions
      // morph this card to its new grid position instead of jumping.
      // Inert when no transition runs or the API is unsupported.
      style={{
        viewTransitionName: vaultCardTransitionName(item.id),
        viewTransitionClass: vaultCardTransitionClass(index),
        transform: swipeX ? `translateX(${swipeX}px)` : undefined,
        transition: swipeDragging
          ? "none"
          : swipeX
            ? "transform 340ms var(--ease-spring)"
            : undefined,
        touchAction: "pan-y",
      }}
      data-swipe-action={cardSwipeAction(swipeX) ?? undefined}
      onPointerDown={(e) => {
        if (!swipeEnabled || e.pointerType === "mouse") return;
        if ((e.target as HTMLElement).closest("button:not(.card-open)")) return;
        swipeRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          locked: null,
          ticked: false,
        };
      }}
      onPointerMove={(e) => {
        const swipe = swipeRef.current;
        if (!swipe || swipe.pointerId !== e.pointerId) return;
        const dx = e.clientX - swipe.startX;
        const dy = e.clientY - swipe.startY;
        if (!swipe.locked && Math.hypot(dx, dy) > 10) {
          swipe.locked = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
          if (swipe.locked === "x") {
            setSwipeDragging(true);
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        }
        if (swipe.locked !== "x") return;
        setSwipeX(swipeOffset(dx));
        if (!swipe.ticked && cardSwipeAction(dx)) {
          swipe.ticked = true;
          hapticTick();
        }
      }}
      onPointerUp={(e) => {
        const swipe = swipeRef.current;
        swipeRef.current = null;
        setSwipeDragging(false);
        if (!swipe || swipe.locked !== "x") {
          setSwipeX(0);
          return;
        }
        const action = cardSwipeAction(e.clientX - swipe.startX);
        setSwipeX(0);
        if (!action || !code || !balanceItem) return;
        suppressClickRef.current = true;
        if (action === "cashier" && onShowCashierCode) {
          onShowCashierCode(item);
        } else if (action === "copy") {
          onCopyCode(item.id, code);
        }
      }}
      onPointerCancel={() => {
        swipeRef.current = null;
        setSwipeDragging(false);
        setSwipeX(0);
      }}
      onClick={() => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        onSelect(item);
      }}
      // iOS Safari only applies :active (the press scale, #66) to
      // non-button elements that carry a touchstart listener.
      onTouchStart={() => {}}
      className={`vault-card group relative cursor-pointer rounded-card p-3.5 sm:p-4 ${
        isUsedOrArchived ? "opacity-60" : ""
      }`}
    >
      {/* Stretched open-button (issue #74): replaces the old
          role-button wrapper that swallowed the h3/meta into one
          giant button name. It covers the card (the ≥44px target),
          while tag/copy/barcode actions sit above it (relative z-10).
          pointer-events-none: mouse/touch clicks land on the article
          onClick and text stays selectable; keyboard/AT activation
          clicks the button itself and bubbles to the same handler. */}
      <button
        type="button"
        aria-label={`פתח את ${item.title}`}
        className="card-open pointer-events-none absolute inset-0 rounded-card"
      />
      <div>
        {/* Top Row: Icon + Brand/Title + Balance / Category */}
        <div className="flex items-start justify-between gap-3">
          {/* Identity block: morphs into the detail sheet header (#71).
              The transition name is assigned imperatively by
              VaultWorkspace only during the open transition, so list
              transitions snapshot it as part of the card surface. */}
          <div data-vault-identity="" className="flex min-w-0 items-start gap-2.5">
            <div
              className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-control shadow-card ring-1 ring-white/40 dark:ring-white/10 ${typeConfig.accentClass}`}
            >
              {item.itemType === "gift_card" && <Gift className="h-[18px] w-[18px]" />}
              {item.itemType === "store_credit" && (
                <ReceiptText className="h-[18px] w-[18px]" />
              )}
              {item.itemType === "document" && <FileText className="h-[18px] w-[18px]" />}
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1 text-xs text-ink-muted">
                <span className="truncate font-medium">
                  {item.merchantOrIssuer}
                </span>
                <span className="shrink-0 opacity-40">·</span>
                <span className="shrink-0">{typeConfig.labelSingular}</span>
              </div>
              <h3 className="mt-0.5 line-clamp-2 text-subhead font-semibold leading-snug tracking-tight text-ink transition-colors duration-fast ease-house group-hover:text-brand-text">
                {item.title}
              </h3>
            </div>
          </div>

          {/* Right/End Summary Metric */}
          {isUndecryptableE2ee ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-danger-soft px-2.5 py-0.5 text-caption font-semibold text-danger">
              <AlertTriangle className="h-3 w-3" />
              שגיאת פענוח
            </span>
          ) : balanceItem ? (
            <div className="shrink-0 text-left">
              <div
                className={`text-lg font-bold leading-tight tracking-tight tabular-nums ${
                  isUsedOrArchived ? "text-ink-muted line-through" : "text-ink"
                }`}
              >
                {formatMoney(
                  item.metadata.remainingBalance,
                  item.metadata.currency
                )}
              </div>
              {item.metadata.remainingBalance !==
                item.metadata.originalAmount && (
                <div className="mt-0.5 text-caption text-ink-muted tabular-nums">
                  מתוך{" "}
                  {formatMoney(
                    item.metadata.originalAmount,
                    item.metadata.currency
                  )}
                </div>
              )}
            </div>
          ) : (
            <span className="shrink-0 rounded-full bg-subtle/85 px-2.5 py-0.5 text-caption font-medium text-ink-secondary">
              {item.metadata.documentCategory}
            </span>
          )}
        </div>

        {/* Hairline Remaining Balance Progress Bar for partially used vouchers */}
        {!isUndecryptableE2ee &&
          balanceItem &&
          !isUsedOrArchived &&
          item.metadata.remainingBalance < item.metadata.originalAmount && (
            <div className="mt-2.5">
              <div className="h-1 w-full overflow-hidden rounded-full bg-subtle/90">
                <div
                  className="h-full rounded-full bg-gradient-to-l from-brand to-[#38bdf8] transition-progress"
                  style={{ width: `${usagePercent}%` }}
                />
              </div>
            </div>
          )}

        {/* Calm Meta Row: Status/Expiry + Inline Attachments + Document Reference */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {isUndecryptableE2ee ? (
              <span className="text-caption text-danger">
                לא ניתן לפענח פריט זה עם המפתח הנוכחי
              </span>
            ) : isUsedOrArchived ? (
              <span className="inline-flex items-center rounded-full bg-subtle/90 px-2 py-0.5 text-caption font-medium text-ink-muted">
                נוצל
              </span>
            ) : isExpired ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-danger-soft px-2 py-0.5 text-caption font-semibold text-danger">
                <Clock className="h-3 w-3" />
                פג תוקף
              </span>
            ) : isExpiringSoon && daysLeft !== null ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 text-caption font-semibold text-warning">
                <Clock className="h-3 w-3" />
                {daysLeft === 0
                  ? "פג תוקף היום"
                  : `עוד ${daysLeft} ימים · ${formatHebrewDate(item.expiresAt!)}`}
              </span>
            ) : item.expiresAt ? (
              <span className="inline-flex items-center gap-1 text-ink-muted">
                <Clock className="h-3 w-3 opacity-75" />
                עד {formatHebrewDate(item.expiresAt)}
              </span>
            ) : (
              <span className="text-ink-muted">ללא תפוגה</span>
            )}

            {item.attachments.length > 0 && (
              <span className="inline-flex items-center gap-0.5 text-caption text-ink-muted tabular-nums">
                <Paperclip className="h-3 w-3 opacity-75" />
                {item.attachments.length}
              </span>
            )}
          </div>

          {!balanceItem && item.metadata.referenceNumber && (
            <span
              dir="ltr"
              className="font-mono text-caption text-ink-muted"
            >
              {item.metadata.referenceNumber}
            </span>
          )}
        </div>
      </div>

      {/* Quiet Compact Tag Row (max 2 visible so cards stay crisp and scannable) */}
      {visibleTags.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {visibleTags.map((tag) => {
            const isActiveTag =
              activeTagFilter !== null &&
              activeTagFilter.toLowerCase() === tag.toLowerCase();
            return (
              <button
                key={tag}
                type="button"
                aria-pressed={isActiveTag}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTag?.(tag);
                }}
                className={`relative z-10 inline-flex min-h-11 items-center rounded-full px-3 py-0.5 text-caption font-medium transition-control ${
                  isActiveTag
                    ? "liquid-pill-active font-semibold underline decoration-2 underline-offset-4"
                    : "bg-subtle/65 text-ink-muted hover:bg-brand-soft hover:text-brand-text"
                }`}
              >
                #{tag}
              </button>
            );
          })}
          {hiddenTagsCount > 0 && (
            <span className="text-caption font-medium text-ink-muted tabular-nums">
              +{hiddenTagsCount}
            </span>
          )}
        </div>
      )}

      {/* Sleek One-Tap Barcode & Copy Checkout Bar */}
      {code && balanceItem && !isUsedOrArchived && (
        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-hairline/65 pt-2.5">
          <span
            dir="ltr"
            className="truncate font-mono text-xs font-medium tracking-wide text-ink-secondary"
          >
            {code}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            {onShowCashierCode && (
              <button
                id={`quick-barcode-${item.id}`}
                type="button"
                aria-label="הצג ברקוד לקופאי"
                title="הצג ברקוד / QR לקופאי"
                onClick={(e) => {
                  e.stopPropagation();
                  onShowCashierCode(item);
                }}
                className="relative z-10 inline-flex h-11 w-11 items-center justify-center rounded-full bg-brand-soft text-brand-text transition-control hover:bg-brand-solid hover:text-white active:scale-95"
              >
                <ScanBarcode className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              id={`copy-code-${item.id}`}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCopyCode(item.id, code);
              }}
              className={`relative z-10 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-semibold transition-control active:scale-95 ${
                isCopied
                  ? "bg-success-soft text-success"
                  : "bg-subtle/85 text-ink-secondary hover:bg-brand-soft hover:text-brand-text"
              }`}
            >
              {isCopied ? (
                <>
                  <Check className="h-3 w-3" />
                  הועתק
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  העתק קוד
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </article>
  );
});
