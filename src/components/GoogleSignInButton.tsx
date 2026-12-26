"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

import { sanitizeInternalRedirectPath } from "@/lib/invite-utils";
import { SERVICE_UNAVAILABLE_MESSAGE } from "@/lib/service-unavailable";

interface GoogleSignInButtonProps {
  nextPath?: string;
  label?: string;
}

export function GoogleSignInButton({
  nextPath,
  label = "התחברות עם חשבון Google",
}: GoogleSignInButtonProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignIn = async () => {
    setLoading(true);
    setError(null);

    try {
      const supabase = createSupabaseBrowserClient();
      const safeNext = nextPath ? sanitizeInternalRedirectPath(nextPath, "") : "";
      const redirectTo = safeNext
        ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`
        : `${window.location.origin}/auth/callback`;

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
      console.error("[GoogleSignInButton] Sign-in is not configured.");
      setError(SERVICE_UNAVAILABLE_MESSAGE);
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
        className="control-pill flex h-12 w-full items-center justify-center gap-3 rounded-control px-5 text-sm font-semibold text-ink transition-control hover:border-brand/50 active:scale-[0.99] disabled:opacity-60"
      >
        {loading ? (
          <Loader2 className="h-5 w-5 animate-spin text-brand-text" />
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
        <span>{loading ? "מעביר ל-Google..." : label}</span>
      </button>

      {error && (
        <p className="rounded-control bg-danger-soft px-3.5 py-2.5 text-center text-xs font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
