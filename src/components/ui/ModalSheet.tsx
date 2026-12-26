"use client";

import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Drawer, SheetShell } from "./ModalShell";

export type ModalSheetMaxWidth = "sm" | "md" | "lg" | "xl" | "2xl";
export type ModalSheetIconTone = "brand" | "gold" | "danger";

const MAX_WIDTH_CLASSES: Record<ModalSheetMaxWidth, string> = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-md",
  lg: "sm:max-w-lg",
  xl: "sm:max-w-xl",
  "2xl": "sm:max-w-2xl",
};

// Plain colored glyph, no icon tile in every sheet header.
const ICON_TONE_CLASSES: Record<ModalSheetIconTone, string> = {
  brand: "text-brand-text",
  gold: "text-gold",
  danger: "text-danger",
};

export interface ModalSheetProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  titleId?: string;
  subtitle?: ReactNode;
  icon?: ReactNode;
  iconTone?: ModalSheetIconTone;
  headerExtra?: ReactNode;
  footer?: ReactNode;
  maxWidth?: ModalSheetMaxWidth;
  zIndexClass?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  canClose?: boolean;
  hideCloseWhenLocked?: boolean;
  closeLabel?: string;
  closeButtonId?: string;
  showDragHandle?: boolean;
  dialogId?: string;
  ariaLabel?: string;
  sheetClassName?: string;
  bodyClassName?: string;
  /**
   * Mobile snap detents (viewport-height fractions, e.g. `[0.55, 1]`).
   * Opens at the last detent. Omit for a single-detent sheet.
   */
  snapPoints?: number[];
  children: ReactNode;
}

/**
 * Standard sheet: bottom drawer on mobile (drag handle, swipe-to-dismiss,
 * snap points, rubber-band), centered dialog on `sm`+. Focus is trapped,
 * initial focus lands on the sheet, and focus returns to the opener on
 * close — all via Base UI Drawer (see ModalShell). Exit animates
 * (slide-down + backdrop fade) before the parent unmounts it.
 */
export function ModalSheet({
  open,
  onClose,
  title,
  titleId,
  subtitle,
  icon,
  iconTone = "brand",
  headerExtra,
  footer,
  maxWidth = "lg",
  zIndexClass = "z-50",
  closeOnBackdrop = true,
  closeOnEscape = true,
  canClose = true,
  hideCloseWhenLocked = false,
  closeLabel = "סגור",
  closeButtonId,
  showDragHandle = true,
  dialogId,
  ariaLabel,
  sheetClassName = "",
  bodyClassName = "",
  snapPoints,
  children,
}: ModalSheetProps) {
  return (
    <SheetShell
      open={open}
      onClose={onClose}
      canClose={canClose}
      closeOnBackdrop={closeOnBackdrop}
      closeOnEscape={closeOnEscape}
      zIndexClass={zIndexClass}
      dialogId={dialogId}
      ariaLabel={
        titleId
          ? undefined
          : (ariaLabel ?? (typeof title === "string" ? title : undefined))
      }
      snapPoints={snapPoints}
      popupClassName={`liquid-sheet pb-safe flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-sheet sm:rounded-sheet ${MAX_WIDTH_CLASSES[maxWidth]} ${sheetClassName}`.trim()}
    >
      {({ requestClose }) => (
        <>
          {/* Drag zone: handle + header. touch-none so the drawer owns the
              gesture; buttons inside are swipe-ignored by Base UI. */}
          <div className="shrink-0 touch-none select-none">
            {showDragHandle && (
              <div className="flex justify-center pt-2.5 sm:hidden">
                <div className="h-1 w-10 rounded-full bg-ink-muted/30" />
              </div>
            )}

            {(title || icon || headerExtra) && (
              <div className="flex items-center justify-between gap-3 border-b border-hairline/80 px-5 py-4">
                <div className="flex min-w-0 items-center gap-2.5">
                  {icon ? (
                    <div
                      className={`flex h-10 w-7 shrink-0 items-center justify-center ${ICON_TONE_CLASSES[iconTone]}`}
                    >
                      {icon}
                    </div>
                  ) : null}
                  <div className="min-w-0">
                    {title ? (
                      <Drawer.Title
                        id={titleId}
                        className="truncate text-base type-title tracking-tight text-ink"
                      >
                        {title}
                      </Drawer.Title>
                    ) : null}
                    {subtitle ? (
                      <p className="truncate text-xs text-ink-muted">
                        {subtitle}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {headerExtra}
                  {(!hideCloseWhenLocked || canClose) && (
                    <button
                      id={closeButtonId}
                      type="button"
                      disabled={!canClose}
                      onClick={requestClose}
                      aria-label={closeLabel}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-subtle/90 text-ink-secondary transition-colors duration-fast ease-house hover:bg-hairline hover:text-ink disabled:opacity-50"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <Drawer.Content
            className={`min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y px-5 py-5 ${bodyClassName}`.trim()}
          >
            {children}
          </Drawer.Content>

          {footer ? (
            <div className="shrink-0 border-t border-hairline/80 px-5 py-3.5">
              {footer}
            </div>
          ) : null}
        </>
      )}
    </SheetShell>
  );
}
