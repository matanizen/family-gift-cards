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
      <body className="flex min-h-dvh items-center justify-center bg-[#edf2f8] px-4 py-10 text-[#0f172a] antialiased">
        <div className="w-full max-w-md rounded-[30px] border border-white/70 bg-white/85 p-8 text-center shadow-xl backdrop-blur-md">
          <h1 className="text-xl font-bold tracking-tight">
            אירעה תקלה בלתי צפויה
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#475569]">
            המידע שלך בכספת שמור ומאובטח. ניתן לנסות לטעון מחדש את הדף.
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => reset()}
              className="rounded-full bg-[#0062cc] px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#0052ad]"
            >
              נסה שוב
            </button>
            <button
              type="button"
              onClick={() => reloadToAppPath("/")}
              className="rounded-full border border-[#cbd5e1] bg-white px-5 py-2.5 text-sm font-semibold text-[#334155] hover:bg-[#f8fafc]"
            >
              חזרה לדף הבית
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
