"use client";

import type { ReactNode } from "react";
import { X } from "lucide-react";
import { useModalLayer } from "@/hooks/useModalLayer";

export type ModalSheetMaxWidth = "sm" | "md" | "lg" | "xl" | "2xl";
export type ModalSheetIconTone = "brand" | "gold" | "danger";

const MAX_WIDTH_CLASSES: Record<ModalSheetMaxWidth, string> = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-md",
  lg: "sm:max-w-lg",
  xl: "sm:max-w-xl",
  "2xl": "sm:max-w-2xl",
};

const ICON_TONE_CLASSES: Record<ModalSheetIconTone, string> = {
  brand: "bg-brand-soft text-brand-text",
  gold: "bg-gold-soft text-gold",
  danger: "bg-danger-soft text-danger",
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
  children: ReactNode;
}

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
  children,
}: ModalSheetProps) {
  useModalLayer({
    open,
    onClose,
    closeOnEscape,
    canClose,
  });

  if (!open) return null;

  const handleBackdropClick = () => {
    if (closeOnBackdrop && canClose) {
      onClose();
    }
  };

  return (
    <div
      id={dialogId}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-label={
        titleId
          ? undefined
          : (ariaLabel ?? (typeof title === "string" ? title : undefined))
      }
      className={`fixed inset-0 ${zIndexClass} flex items-end justify-center overflow-hidden bg-black/45 p-0 backdrop-blur-sm sm:items-center sm:p-4`}
      onClick={handleBackdropClick}
    >
      <div
        className={`liquid-sheet animate-sheet-up pb-safe flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[32px] sm:rounded-[32px] ${MAX_WIDTH_CLASSES[maxWidth]} ${sheetClassName}`.trim()}
        onClick={(e) => e.stopPropagation()}
      >
        {showDragHandle && (
          <div className="flex shrink-0 justify-center pt-2.5 sm:hidden">
            <div className="h-1 w-10 rounded-full bg-ink-muted/30" />
          </div>
        )}

        {(title || icon || headerExtra) && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline/80 px-5 py-4">
            <div className="flex min-w-0 items-center gap-2.5">
              {icon ? (
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${ICON_TONE_CLASSES[iconTone]}`}
                >
                  {icon}
                </div>
              ) : null}
              <div className="min-w-0">
                {title ? (
                  <h2
                    id={titleId}
                    className="truncate text-base font-bold tracking-tight text-ink"
                  >
                    {title}
                  </h2>
                ) : null}
                {subtitle ? (
                  <p className="truncate text-xs text-ink-muted">{subtitle}</p>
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
                  onClick={onClose}
                  aria-label={closeLabel}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-subtle/90 text-ink-secondary transition-colors hover:bg-hairline hover:text-ink disabled:opacity-50"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        )}

        <div
          className={`min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y px-5 py-5 ${bodyClassName}`.trim()}
        >
          {children}
        </div>

        {footer ? (
          <div className="shrink-0 border-t border-hairline/80 px-5 py-3.5">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
