"use client";

import type { CSSProperties } from "react";
import { CheckCircle2, RotateCcw } from "lucide-react";
import { useExitPresence } from "@/hooks/useExitPresence";

export interface ToastHostProps {
  message: string | null;
  undoLabel?: string;
  onUndo?: () => void;
  id?: string;
}

/**
 * Floating Liquid Glass notification toast anchored above CashierCodeModal (`z-[90]`).
 * Animates in and out (220ms house curve, opacity-only under reduced
 * motion); a new message mid-exit interrupts and replaces it.
 */
export function ToastHost({
  message,
  undoLabel = "בטל",
  onUndo,
  id = "vault-toast",
}: ToastHostProps) {
  const { rendered, exiting } = useExitPresence(message);

  if (!rendered) return null;

  return (
    <div
      id={id}
      role="status"
      aria-live="polite"
      data-exiting={exiting || undefined}
      style={{ "--toast-shift": "8px" } as CSSProperties}
      className="toast-motion pointer-events-none fixed inset-x-0 bottom-24 z-[90] flex justify-center px-4 sm:bottom-6"
    >
      <div className="liquid-dock pointer-events-auto flex max-w-md items-center gap-2.5 rounded-full px-4 py-2.5 text-xs font-semibold text-ink shadow-xl">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
        <span className="min-w-0 truncate">{rendered}</span>
        {onUndo ? (
          <button
            type="button"
            onClick={onUndo}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-[11px] font-bold text-brand-text transition-colors hover:bg-brand/20"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{undoLabel}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
