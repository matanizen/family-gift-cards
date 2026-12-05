"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function GoogleSignInButton() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignIn = async () => {
    setLoading(true);
    setError(null);

    try {
      const supabase = createSupabaseBrowserClient();
      const redirectTo = `${window.location.origin}/auth/callback`;

      const { error: signInError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          queryParams: {
            prompt: "select_account",
          },
        },
      });

      if (signInError) {
        setError("לא הצלחנו להתחיל התחברות עם Google. נסה שוב בעוד רגע.");
        setLoading(false);
      }
    } catch {
      setError("חיבור ההתחברות עדיין לא הוגדר בסביבה זו.");
      setLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      <button
        id="google-signin-button"
        type="button"
        disabled={loading}
        onClick={handleSignIn}
        className="flex h-12 w-full items-center justify-center gap-3 rounded-2xl border border-border-strong bg-card px-5 text-sm font-semibold text-ink shadow-xs transition-all hover:border-brand hover:bg-canvas active:scale-[0.99] disabled:opacity-60"
      >
        {loading ? (
          <Loader2 className="h-5 w-5 animate-spin text-brand" />
        ) : (
          <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
            />
            <path
              fill="#34A853"
              d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
            />
            <path
              fill="#FBBC05"
              d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z"
            />
            <path
              fill="#EA4335"
              d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
            />
          </svg>
        )}
        <span>{loading ? "מעביר ל-Google..." : "התחברות עם חשבון Google"}</span>
      </button>

      {error && (
        <p className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-center text-xs font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
