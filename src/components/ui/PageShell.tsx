import type { ReactNode } from "react";

export interface PageShellProps {
  children: ReactNode;
  size?: "md" | "lg";
  as?: "section" | "article";
  centered?: boolean;
  cardClassName?: string;
  mainClassName?: string;
}

export function PageShell({
  children,
  size = "md",
  as = "section",
  centered = size === "md",
  cardClassName = "",
  mainClassName = "",
}: PageShellProps) {
  const Tag = as;
  const maxWidthClass = size === "lg" ? "max-w-2xl" : "max-w-md";
  const layoutClass = centered
    ? "flex items-center justify-center py-10"
    : "py-8 sm:py-12";

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className={`pt-safe pb-safe min-h-dvh safe-inline-4 outline-none ${layoutClass} ${mainClassName}`.trim()}
    >
      <Tag
        className={`surface-card w-full ${maxWidthClass} ${
          centered ? "" : "mx-auto"
        } rounded-sheet p-6 sm:p-8 ${cardClassName}`.trim()}
      >
        {children}
      </Tag>
    </main>
  );
}

export function PageShellSkeleton({
  heightClass = "h-80",
  size = "md",
}: {
  heightClass?: string;
  size?: "md" | "lg";
}) {
  const maxWidthClass = size === "lg" ? "max-w-2xl" : "max-w-md";
  return (
    <main id="main-content" tabIndex={-1} className="pt-safe pb-safe flex min-h-dvh items-center justify-center safe-inline-4 py-10 outline-none">
      <div
        className={`surface-card ${heightClass} w-full ${maxWidthClass} animate-pulse rounded-sheet`}
      />
    </main>
  );
}
