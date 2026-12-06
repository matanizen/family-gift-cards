"use client";

import { AlertTriangle, RotateCcw } from "lucide-react";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="pt-safe pb-safe flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <section className="vault-card w-full max-w-md rounded-3xl p-6 text-center sm:p-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-danger-soft text-danger">
          <AlertTriangle className="h-7 w-7" />
        </div>
        <h1 className="mt-5 text-xl font-bold text-ink">
          אירעה שגיאה בטעינת הכספת
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
          ייתכן שיש בעיית תקשורת זמנית מול מסד הנתונים. המידע שלך שמור ובטוח —
          נסה לטעון שוב.
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-6 inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-brand px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-hover"
        >
          <RotateCcw className="h-4 w-4" />
          נסה שוב
        </button>
      </section>
    </main>
  );
}
