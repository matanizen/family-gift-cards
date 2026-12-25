import type { ReactNode } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
} from "lucide-react";

export type AlertBannerVariant = "error" | "warning" | "info" | "success";

const VARIANT_CLASSES: Record<AlertBannerVariant, string> = {
  error: "border-danger/20 bg-danger-soft text-danger",
  warning: "border-warning/25 bg-warning-soft text-warning",
  info: "border-brand/20 bg-brand-soft/60 text-brand-text",
  success: "border-success/25 bg-success-soft text-success",
};

const DEFAULT_ICONS: Record<AlertBannerVariant, typeof AlertCircle> = {
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
  success: CheckCircle2,
};

export interface AlertBannerProps {
  variant?: AlertBannerVariant;
  id?: string;
  role?: "alert" | "status";
  icon?: ReactNode;
  showIcon?: boolean;
  centered?: boolean;
  className?: string;
  children: ReactNode;
}

export function AlertBanner({
  variant = "error",
  id,
  role,
  icon,
  showIcon = true,
  centered = false,
  className = "",
  children,
}: AlertBannerProps) {
  const Icon = DEFAULT_ICONS[variant];
  const resolvedRole =
    role ?? (variant === "error" || variant === "warning" ? "alert" : "status");

  return (
    <div
      id={id}
      role={resolvedRole}
      className={[
        "rounded-control border px-3.5 py-2.5 text-xs font-medium",
        centered
          ? "text-center"
          : "flex items-start gap-2.5 text-right",
        VARIANT_CLASSES[variant],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {!centered && showIcon ? (
        icon ?? <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      ) : null}
      <span className={centered ? undefined : "min-w-0 flex-1 leading-relaxed"}>
        {children}
      </span>
    </div>
  );
}
