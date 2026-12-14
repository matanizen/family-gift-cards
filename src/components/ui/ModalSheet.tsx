"use client";

import type { ReactNode } from "react";
import { X } from "lucide-react";
import { useModalLayer } from "@/hooks/useModalLayer";

export type ModalSheetMaxWidth = "sm" | "md" | "lg" | "xl" | "2xl";

const MAX_WIDTH_CLASSES: Record<ModalSheetMaxWidth, string> = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-md",
  lg: "sm:max-w-lg",
  xl: "sm:max-w-xl",
  "2xl": "sm:max-w-2xl",
};

export interface ModalSheetProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  headerExtra?: ReactNode;
  footer?: ReactNode;
  maxWidth?: ModalSheetMaxWidth;
  zIndexClass?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  canClose?: boolean;
  closeLabel?: string;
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
  subtitle,
  icon,
  headerExtra,
  footer,
  maxWidth = "lg",
  zIndexClass = "z-50",
  closeOnBackdrop = true,
  closeOnEscape = true,
  canClose = true,
  closeLabel = "סגור",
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
      aria-label={ariaLabel ?? (typeof title === "string" ? title : undefined)}
      className={`fixed inset-0 ${zIndexClass} flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-sm sm:items-center sm:p-4`}
      onClick={handleBackdropClick}
    >
      <div
        className={`liquid-sheet animate-sheet-up pb-safe flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[30px] sm:rounded-[30px] ${MAX_WIDTH_CLASSES[maxWidth]} ${sheetClassName}`.trim()}
        onClick={(e) => e.stopPropagation()}
      >
        {(title || icon || headerExtra) && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline/70 px-5 py-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              {icon ? (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                  {icon}
                </div>
              ) : null}
              <div className="min-w-0">
                {title ? (
                  <h2 className="truncate text-base font-bold text-ink sm:text-lg">
                    {title}
                  </h2>
                ) : null}
                {subtitle ? (
                  <p className="truncate text-xs text-ink-secondary">
                    {subtitle}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {headerExtra}
              {canClose && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={closeLabel}
                  className="liquid-orb flex h-9 w-9 items-center justify-center rounded-full text-ink-secondary hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        )}

        <div
          className={`min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6 ${bodyClassName}`.trim()}
        >
          {children}
        </div>

        {footer ? (
          <div className="shrink-0 border-t border-hairline/70 px-5 py-3.5 sm:px-6">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
