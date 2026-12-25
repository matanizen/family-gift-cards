"use client";

import { useEffect } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

function isDynamicChunkError(error: Error): boolean {
  const text = `${error.name} ${error.message}`.toLowerCase();
  return (
    text.includes("chunkloaderror") ||
    text.includes("loading chunk") ||
    text.includes("dynamically imported module") ||
    text.includes("importing a module script failed")
  );
}

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const isChunkError = isDynamicChunkError(error);
  const isOfflineChunkError =
    isChunkError && typeof navigator !== "undefined" && !navigator.onLine;

  useEffect(() => {
    console.error("[VaultErrorBoundary]", error);
  }, [error]);

  const handleRetry = () => {
    if (isChunkError && !isOfflineChunkError) {
      window.location.reload();
      return;
    }
    reset();
  };

  return (
    <main id="main-content" tabIndex={-1} className="pt-safe pb-safe flex min-h-dvh items-center justify-center safe-inline-4 py-10 outline-none">
      <section className="surface-card w-full max-w-md rounded-sheet p-6 text-center sm:p-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-control bg-danger-soft text-danger">
          <AlertTriangle className="h-7 w-7" />
        </div>
        <h1 className="mt-5 text-xl font-bold tracking-tight text-ink">
          {isOfflineChunkError
            ? "מסך זה זמין רק עם חיבור לאינטרנט"
            : isChunkError
              ? "עודכנה גרסה חדשה של הכספת"
              : "אירעה שגיאה בטעינת הכספת"}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
          {isOfflineChunkError
            ? "אין כרגע קליטה. ניתן לחזור לכספת ולהציג ברקודים וקודים לקופה כרגיל."
            : isChunkError
              ? "האפליקציה עודכנה ברקע. לחיצה על הכפתור תרענן את המסך בצורה בטוחה — כל המידע שלך שמור."
              : "ייתכן שיש בעיית תקשורת זמנית מול מסד הנתונים. המידע שלך שמור ובטוח — נסה לטעון שוב."}
        </p>
        <button
          type="button"
          onClick={handleRetry}
          className="liquid-brand-btn mt-6 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold"
        >
          <RotateCcw className="h-4 w-4" />
          {isOfflineChunkError
            ? "חזור לכספת"
            : isChunkError
              ? "רענן לגרסה החדשה"
              : "נסה שוב"}
        </button>
      </section>
    </main>
  );
}
