"use client";

import { useEffect } from "react";
import { reloadToAppPath } from "@/lib/offline-cache";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[GlobalError]", error);
  }, [error]);

  return (
    <html lang="he" dir="rtl">
      <body className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10 text-ink antialiased">
        <div className="w-full max-w-md rounded-sheet border border-hairline bg-card-solid p-8 text-center shadow-overlay">
          <h1 className="text-xl type-title tracking-tight">
            אירעה תקלה בלתי צפויה
          </h1>
          <p className="mt-2 text-sm type-body leading-relaxed text-ink-secondary">
            נסה לטעון מחדש את הדף.
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => reset()}
              className="rounded-control bg-brand-solid px-5 py-2.5 text-sm type-action text-white shadow-card hover:bg-brand-solid-hover"
            >
              נסה שוב
            </button>
            <button
              type="button"
              onClick={() => reloadToAppPath("/")}
              className="rounded-control border border-hairline bg-card-solid px-5 py-2.5 text-sm type-action text-ink-secondary hover:bg-subtle"
            >
              חזרה לדף הבית
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
