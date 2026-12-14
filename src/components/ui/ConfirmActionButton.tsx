"use client";

import { useEffect, useState, type ReactNode } from "react";
import { GlassButton, type GlassButtonSize } from "@/components/ui/GlassButton";

export interface ConfirmActionButtonProps {
  label: string;
  confirmLabel?: string;
  cancelLabel?: string;
  icon?: ReactNode;
  size?: GlassButtonSize;
  loading?: boolean;
  disabled?: boolean;
  autoResetMs?: number;
  className?: string;
  onConfirm: () => void | Promise<void>;
}

/**
 * Two-step confirmation button preventing accidental destructive taps on mobile.
 */
export function ConfirmActionButton({
  label,
  confirmLabel = "אשר מחיקה",
  cancelLabel = "ביטול",
  icon,
  size = "sm",
  loading = false,
  disabled = false,
  autoResetMs = 5000,
  className = "",
  onConfirm,
}: ConfirmActionButtonProps) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed || loading || autoResetMs <= 0) return;
    const timer = window.setTimeout(() => setArmed(false), autoResetMs);
    return () => window.clearTimeout(timer);
  }, [armed, loading, autoResetMs]);

  if (!armed) {
    return (
      <GlassButton
        variant="danger"
        size={size}
        disabled={disabled || loading}
        icon={icon}
        className={className}
        onClick={() => setArmed(true)}
      >
        {label}
      </GlassButton>
    );
  }

  return (
    <div className={`inline-flex items-center gap-1.5 ${className}`.trim()}>
      <GlassButton
        variant="danger-solid"
        size={size}
        loading={loading}
        disabled={disabled}
        onClick={async () => {
          await onConfirm();
          setArmed(false);
        }}
      >
        {confirmLabel}
      </GlassButton>
      <GlassButton
        variant="secondary"
        size={size}
        disabled={loading}
        onClick={() => setArmed(false)}
      >
        {cancelLabel}
      </GlassButton>
    </div>
  );
}
