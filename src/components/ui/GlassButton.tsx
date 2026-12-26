import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2 } from "lucide-react";

export type GlassButtonVariant =
  | "brand"
  | "glass"
  | "secondary"
  | "danger"
  | "danger-solid"
  | "ghost";

export type GlassButtonSize = "xs" | "sm" | "md" | "lg";

const VARIANT_CLASSES: Record<GlassButtonVariant, string> = {
  brand: "liquid-brand-btn type-action",
  glass: "control-pill type-action text-ink hover:text-brand-text",
  secondary:
    "bg-subtle/80 type-action text-ink-secondary hover:bg-hairline hover:text-ink",
  danger:
    // Hover strengthens the border instead of deepening the tint:
    // danger text on danger/20 drops below AA in dark mode (4.36:1).
    "border border-danger/20 bg-danger-soft type-action text-danger hover:border-danger/45",
  "danger-solid":
    "bg-danger-solid type-action text-white shadow-card hover:opacity-hover",
  ghost:
    "type-action text-ink-secondary hover:bg-subtle hover:text-ink",
};

const SIZE_CLASSES: Record<GlassButtonSize, string> = {
  // xs/sm render a 36px visual pill inside the 44px hit area (#68):
  // full-height small buttons looked inflated next to their text.
  xs: "h-9 px-3 text-xs gap-1.5",
  sm: "h-9 px-3.5 text-xs gap-1.5",
  md: "h-11 px-4 text-sm gap-2",
  lg: "h-12 px-5 text-sm gap-2",
};

// Pill budget: rounded-full is for chips/icon buttons/badges. Chip-sized
// buttons (xs/sm) keep the pill; md/lg actions take the control radius.
const RADIUS_CLASSES: Record<GlassButtonSize, string> = {
  xs: "rounded-full",
  sm: "rounded-full",
  md: "rounded-control",
  lg: "rounded-control",
};

const HIT_HEIGHT: Record<GlassButtonSize, string> = {
  xs: "h-11",
  sm: "h-11",
  md: "h-11",
  lg: "h-12",
};

export function glassButtonClassName({
  variant = "brand",
  size = "md",
  fullWidth = false,
  className = "",
}: {
  variant?: GlassButtonVariant;
  size?: GlassButtonSize;
  fullWidth?: boolean;
  className?: string;
} = {}): string {
  return [
    "inline-flex items-center justify-center transition-control active:scale-[0.98] disabled:pointer-events-none disabled:opacity-muted",
    RADIUS_CLASSES[size],
    VARIANT_CLASSES[variant],
    // Direct className use (links) keeps the 44px floor height.
    size === "xs" || size === "sm" ? "h-11" : SIZE_CLASSES[size],
    size === "xs" ? "px-3 text-xs gap-1.5" : size === "sm" ? "px-3.5 text-xs gap-1.5" : "",
    fullWidth ? "w-full" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

export interface GlassButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: GlassButtonVariant;
  size?: GlassButtonSize;
  fullWidth?: boolean;
  loading?: boolean;
  icon?: ReactNode;
}

export function GlassButton({
  variant = "brand",
  size = "md",
  fullWidth = false,
  loading = false,
  icon,
  disabled,
  type = "button",
  className = "",
  children,
  ...rest
}: GlassButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={[
        "compact-hit inline-flex items-center justify-center active:scale-[0.98] disabled:pointer-events-none disabled:opacity-muted",
        HIT_HEIGHT[size],
        fullWidth ? "w-full" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...rest}
    >
      <span
        className={[
          "compact-visual inline-flex items-center justify-center transition-control",
          RADIUS_CLASSES[size],
          VARIANT_CLASSES[variant],
          SIZE_CLASSES[size],
          fullWidth ? "w-full" : "",
        ].join(" ")}
      >
        {loading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : icon}
        {children}
      </span>
    </button>
  );
}
