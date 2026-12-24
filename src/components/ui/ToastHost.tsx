"use client";

import { useRef, useState } from "react";
import { CheckCircle2, RotateCcw, Trash2, X } from "lucide-react";

export interface ToastEntry {
  id: string;
  message: string;
  kind: "info" | "undo-delete";
  /** True while the exit animation plays, just before removal. */
  leaving?: boolean;
}

export interface ToastHostProps {
  toasts: ToastEntry[];
  onUndo?: (toastId: string) => void;
  /** Dismiss a toast. For undo-delete toasts this finalizes the deletion. */
  onDismiss?: (toastId: string) => void;
  /** Pause the auto-dismiss/undo timer (hover or keyboard focus inside). */
  onPause?: (toastId: string, source: "hover" | "focus") => void;
  onResume?: (toastId: string, source: "hover" | "focus") => void;
  id?: string;
}

const SWIPE_DISMISS_PX = 72;

function ToastCard({
  toast,
  onUndo,
  onDismiss,
  onPause,
  onResume,
}: {
  toast: ToastEntry;
  onUndo?: (toastId: string) => void;
  onDismiss?: (toastId: string) => void;
  onPause?: (toastId: string, source: "hover" | "focus") => void;
  onResume?: (toastId: string, source: "hover" | "focus") => void;
}) {
  const [dragX, setDragX] = useState(0);
  const dragRef = useRef<{ pointerId: number; startX: number } | null>(null);
  const isUndo = toast.kind === "undo-delete";

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Buttons keep their own click/keyboard behavior; drag starts elsewhere.
    if ((e.target as HTMLElement).closest("button")) return;
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
    setDragX(e.clientX - dragRef.current.startX);
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
    const dx = e.clientX - dragRef.current.startX;
    dragRef.current = null;
    setDragX(0);
    if (Math.abs(dx) >= SWIPE_DISMISS_PX) onDismiss?.(toast.id);
  };

  return (
    <div
      role="status"
      data-exiting={toast.leaving || undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onMouseEnter={() => onPause?.(toast.id, "hover")}
      onMouseLeave={() => onResume?.(toast.id, "hover")}
      onFocus={() => onPause?.(toast.id, "focus")}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          onResume?.(toast.id, "focus");
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onDismiss?.(toast.id);
      }}
      style={
        dragX !== 0
          ? {
              transform: `translateX(${dragX}px)`,
              opacity: Math.max(0.25, 1 - Math.abs(dragX) / 220),
            }
          : undefined
      }
      className={`liquid-dock pointer-events-none flex min-h-11 w-full max-w-md touch-pan-y items-center gap-2 rounded-full ps-4 pe-1.5 py-1 text-sm font-semibold text-ink shadow-xl ${
        toast.leaving ? "animate-toast-out" : "animate-toast-in"
      }`}
    >
      {isUndo ? (
        <Trash2 aria-hidden className="h-4 w-4 shrink-0 text-danger" />
      ) : (
        <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-success" />
      )}
      <span className="min-w-0 flex-1 truncate">{toast.message}</span>
      {isUndo && onUndo ? (
        <button
          type="button"
          onClick={() => onUndo(toast.id)}
          className="pointer-events-auto inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-brand-soft px-3.5 text-sm font-bold text-brand-text transition-colors hover:bg-brand/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          <RotateCcw aria-hidden className="h-4 w-4" />
          <span>בטל</span>
        </button>
      ) : null}
      {onDismiss ? (
        <button
          type="button"
          onClick={() => onDismiss(toast.id)}
          aria-label={isUndo ? "סגירה ומחיקה סופית" : "סגירת הודעה"}
          className="pointer-events-auto inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  );
}

/**
 * Stacked floating Liquid Glass toasts anchored above the bottom dock
 * (`z-[90]`, above CashierCodeModal). Announced via a polite live region;
 * focus is never stolen — keyboard users Tab to the undo/close buttons,
 * which pauses the timer while focused.
 */
export function ToastHost({
  toasts,
  onUndo,
  onDismiss,
  onPause,
  onResume,
  id = "vault-toast",
}: ToastHostProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      id={id}
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed inset-x-0 bottom-24 z-[90] flex flex-col items-center gap-2 px-4 sm:bottom-6"
    >
      {toasts.map((toast) => (
        <ToastCard
          key={toast.id}
          toast={toast}
          onUndo={onUndo}
          onDismiss={onDismiss}
          onPause={onPause}
          onResume={onResume}
        />
      ))}
    </div>
  );
}
