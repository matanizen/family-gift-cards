import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { Lock, ShieldCheck } from "lucide-react";
import { GoogleSignInButton } from "@/components/GoogleSignInButton";
import { AlertBanner, PageShell } from "@/components/ui";
import { sanitizeInternalRedirectPath } from "@/lib/invite-utils";

export const metadata = {
  title: "התחברות",
};

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  auth_failed:
    "ההתחברות עם Google לא הושלמה. נסה שוב או בדוק את החיבור לאינטרנט.",
  auth_cancelled: "תהליך ההתחברות בוטל. ניתן להתחבר בכל עת.",
  missing_code: "חסר קוד אימות מ-Google. נסה להתחבר שוב.",
};

async function LoginActions({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string | string[];
    next?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const rawError = params.error;
  const errorKey = Array.isArray(rawError) ? rawError[0] : rawError;
  const rawNext = params.next;
  const nextParam = Array.isArray(rawNext) ? rawNext[0] : rawNext;
  const safeNext = nextParam
    ? sanitizeInternalRedirectPath(nextParam, "")
    : undefined;

  const message = errorKey
    ? AUTH_ERROR_MESSAGES[errorKey] ??
      "אירעה שגיאה בתהליך ההתחברות. נסה שוב בעוד רגע."
    : null;

  return (
    <>
      {message && (
        <AlertBanner
          id="login-error-banner"
          variant="error"
          className="mt-5 px-4 py-3"
        >
          {message}
        </AlertBanner>
      )}

      <div className="mt-6">
        <GoogleSignInButton nextPath={safeNext} />
      </div>
    </>
  );
}

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string | string[];
    next?: string | string[];
  }>;
}) {
  return (
    <PageShell>
      <div className="flex flex-col items-center text-center">
        <Image
          src="/icons/icon-192.png"
          alt="הכספת המשפחתית"
          width={76}
          height={76}
          priority
          className="rounded-card shadow-raised ring-1 ring-white/50"
        />

        <h1 className="mt-5 text-2xl font-bold tracking-tight text-ink">
          הכספת המשפחתית
        </h1>
        <p className="mt-2 max-w-xs text-sm leading-relaxed text-ink-secondary">
          שוברי מתנה, זיכויים ומסמכים חשובים במקום אחד מאובטח — לכל משפחה
          כספת פרטית משלה.
        </p>
      </div>

      <Suspense
        fallback={
          <div className="mt-6">
            <GoogleSignInButton />
          </div>
        }
      >
        <LoginActions searchParams={searchParams} />
      </Suspense>

      <div className="mt-6 space-y-2.5 rounded-card border border-hairline/80 bg-card-solid shadow-card p-4 text-xs text-ink-secondary">
        <div className="flex items-center gap-2 font-semibold text-brand-text">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>כספת משפחתית מבודדת ומוצפנת</span>
        </div>
        <p className="leading-relaxed">
          התחברו עם Google כדי ליצור כספת משפחתית חדשה בחינם או להצטרף לכספת
          קיימת באמצעות קישור הזמנה.
        </p>
        <div className="flex items-center gap-1.5 pt-1 text-caption text-ink-muted">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          <span>
            מוגן ב-
            <span dir="ltr" className="whitespace-nowrap">
              AES-256-GCM
            </span>
            ,{" "}
            <span dir="ltr" className="whitespace-nowrap">
              OAuth 2.0
            </span>{" "}
            ובידוד נתונים מלא{" "}
            <span dir="ltr" className="whitespace-nowrap">
              (RLS)
            </span>
          </span>
        </div>
      </div>

      <footer className="mt-5 flex items-center justify-center gap-4 text-xs text-ink-muted">
        <Link
          href="/privacy"
          className="transition-colors duration-fast ease-house hover:text-brand-text hover:underline"
        >
          מדיניות פרטיות
        </Link>
        <span aria-hidden="true">•</span>
        <Link
          href="/terms"
          className="transition-colors duration-fast ease-house hover:text-brand-text hover:underline"
        >
          תנאי שימוש
        </Link>
      </footer>
    </PageShell>
  );
}
