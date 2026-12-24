import type { HTMLAttributes, ReactNode } from "react";

export type GlassPillVariant =
  | "subtle"
  | "brand"
  | "warning"
  | "danger"
  | "success"
  | "glass";

export type GlassPillSize = "xs" | "sm" | "md";

const VARIANT_CLASSES: Record<GlassPillVariant, string> = {
  subtle: "bg-subtle/85 text-ink-secondary",
  brand: "bg-brand-soft text-brand-text",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  success: "bg-success-soft text-success",
  glass: "control-pill text-ink",
};

const SIZE_CLASSES: Record<GlassPillSize, string> = {
  xs: "px-2.5 py-0.5 text-caption gap-1",
  sm: "px-3 py-1 text-xs gap-1.5",
  md: "px-3.5 py-1.5 text-xs gap-1.5",
};

export interface GlassPillProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: GlassPillVariant;
  size?: GlassPillSize;
  children: ReactNode;
}

export function GlassPill({
  variant = "subtle",
  size = "sm",
  className = "",
  children,
  ...rest
}: GlassPillProps) {
  return (
    <span
      className={[
        "inline-flex items-center rounded-full font-semibold",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...rest}
    >
      {children}
    </span>
  );
}
