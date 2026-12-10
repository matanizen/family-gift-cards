"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Link2,
  Loader2,
  Lock,
  Plus,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { createHouseholdAction } from "@/app/actions/household";
import { SignOutButton } from "@/components/SignOutButton";
import { extractInviteDestination } from "@/lib/invite-utils";
import {
  clearOfflinePagesCache,
  reloadToAppPath,
} from "@/lib/offline-cache";

interface OnboardingClientProps {
  email: string | null;
  defaultDisplayName: string;
  isLiveMode: boolean;
  hasExistingVault: boolean;
}

const INPUT_CLASS =
  "block h-11 w-full min-w-0 max-w-full appearance-none rounded-2xl border border-hairline bg-card/80 px-3.5 text-base text-ink placeholder:text-ink-muted transition-colors focus:border-brand focus:bg-card focus:outline-none sm:text-sm";

export function OnboardingClient({
  email,
  defaultDisplayName,
  isLiveMode,
  hasExistingVault,
}: OnboardingClientProps) {
  const router = useRouter();
  const [mode, setMode] = useState<"create" | "join">("create");
  const [vaultName, setVaultName] = useState("");
  const [displayName, setDisplayName] = useState(defaultDisplayName);
  const [inviteInput, setInviteInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const trimmedName = vaultName.trim();
    const trimmedDisplay = displayName.trim();
    if (trimmedName.length < 2) {
      setError("יש להזין שם לכספת המשפחתית (לפחות 2 תווים).");
      return;
    }
    if (!trimmedDisplay) {
      setError("יש להזין את שמך לתצוגה בכספת.");
      return;
    }

    if (!isLiveMode) {
      setError("מצב דמו מקומי — ליצירת כספת בענן יש לחבר Supabase.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await createHouseholdAction({
        name: trimmedName,
        displayName: trimmedDisplay,
      });
      if (res.error) {
        setError(res.error);
        return;
      }
      await clearOfflinePagesCache();
      reloadToAppPath("/");
    } catch {
      setError("שגיאת תקשורת ביצירת הכספת. נסה שוב בעוד רגע.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const dest = extractInviteDestination(inviteInput);
    if (!dest) {
      setError(
        "לא זיהינו קישור או קוד הזמנה תקין. הדבק את הקישור המלא שקיבלת בוואטסאפ."
      );
      return;
    }

    router.push(`/join/${dest.token}${dest.hash}`);
  };

  return (
    <main className="pt-safe pb-safe flex min-h-dvh items-center justify-center px-4 py-10">
      <section className="liquid-glass w-full max-w-md rounded-[32px] p-6 sm:p-8">
        {hasExistingVault && (
          <div className="mb-4">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-full bg-subtle/85 px-3 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:bg-hairline hover:text-ink"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              <span>חזרה לכספת שלי</span>
            </Link>
          </div>
        )}

        <div className="flex flex-col items-center text-center">
          <Image
            src="/icons/icon-192.png"
            alt="הכספת המשפחתית"
            width={68}
            height={68}
            priority
            className="rounded-3xl shadow-lg ring-1 ring-white/50"
          />

          <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink">
            {hasExistingVault ? "יצירת כספת משפחתית נוספת" : "ברוכים הבאים לכספת המשפחתית"}
          </h1>
          <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-ink-secondary">
            {hasExistingVault
              ? "תוכל לנהל מספר כספות במקביל (למשל הכספת הביתית + כספת ההורים) ולהחליף ביניהן בלחיצה."
              : "פתחו כספת משפחתית פרטית ומוצפנת תוך שניות, או הצטרפו לכספת קיימת עם קישור הזמנה."}
          </p>

          {email && (
            <div
              dir="ltr"
              className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-subtle/85 px-3.5 py-1 font-mono text-xs text-ink-secondary"
            >
              {email}
            </div>
          )}
        </div>

        {!isLiveMode && (
          <div className="mt-4 rounded-2xl border border-brand/20 bg-brand-soft/60 px-3.5 py-2.5 text-center text-xs font-medium text-brand">
            תצוגת דמו מקומית — ניתן לבדוק את תהליך ההצטרפות והטופס כאן.
          </div>
        )}

        {/* Smooth Liquid Glass Segmented Mode Switcher */}
        <div
          role="tablist"
          aria-label="בחירת פעולה"
          className="mt-6 rounded-full bg-subtle/85 p-1"
        >
          <div className="relative grid grid-cols-2">
            <span
              aria-hidden="true"
              className="liquid-tab-indicator pointer-events-none absolute inset-y-0 right-0 w-1/2 rounded-full"
              style={{
                transform: `translate3d(${mode === "create" ? 0 : -100}%, 0, 0)`,
              }}
            />
            <button
              id="onboarding-tab-create"
              type="button"
              role="tab"
              aria-selected={mode === "create"}
              onClick={() => {
                setMode("create");
                setError(null);
              }}
              className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full py-2.5 text-xs font-semibold transition-colors ${
                mode === "create"
                  ? "text-brand"
                  : "text-ink-secondary hover:text-ink"
              }`}
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>כספת חדשה</span>
            </button>
            <button
              id="onboarding-tab-join"
              type="button"
              role="tab"
              aria-selected={mode === "join"}
              onClick={() => {
                setMode("join");
                setError(null);
              }}
              className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full py-2.5 text-xs font-semibold transition-colors ${
                mode === "join"
                  ? "text-brand"
                  : "text-ink-secondary hover:text-ink"
              }`}
            >
              <Users className="h-3.5 w-3.5 shrink-0" />
              <span>הצטרפות עם קישור</span>
            </button>
          </div>
        </div>

        {/* Form Body */}
        {mode === "create" ? (
          <form
            id="onboarding-create-form"
            onSubmit={handleCreate}
            className="mt-5 space-y-4"
          >
            <div>
              <label
                htmlFor="onboarding-vault-name"
                className="mb-1.5 block text-xs font-semibold text-ink-secondary"
              >
                שם הכספת המשפחתית *
              </label>
              <input
                id="onboarding-vault-name"
                type="text"
                required
                maxLength={80}
                value={vaultName}
                onChange={(e) => setVaultName(e.target.value)}
                placeholder="למשל: הכספת של משפחת כהן"
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label
                htmlFor="onboarding-display-name"
                className="mb-1.5 block text-xs font-semibold text-ink-secondary"
              >
                השם שלך בכספת *
              </label>
              <input
                id="onboarding-display-name"
                type="text"
                required
                maxLength={60}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="למשל: מתן / דנה"
                className={INPUT_CLASS}
              />
            </div>

            {error && (
              <p
                id="onboarding-error"
                role="alert"
                className="rounded-2xl bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
              >
                {error}
              </p>
            )}

            <button
              id="onboarding-create-submit"
              type="submit"
              disabled={submitting}
              className="liquid-brand-btn flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              <span>{submitting ? "יוצר כספת מאובטחת..." : "צור כספת משפחתית חדשה"}</span>
            </button>
          </form>
        ) : (
          <form
            id="onboarding-join-form"
            onSubmit={handleJoinSubmit}
            className="mt-5 space-y-4"
          >
            <div>
              <label
                htmlFor="onboarding-invite-input"
                className="mb-1.5 block text-xs font-semibold text-ink-secondary"
              >
                קישור הזמנה מוואטסאפ או קוד הזמנה *
              </label>
              <textarea
                id="onboarding-invite-input"
                rows={3}
                required
                value={inviteInput}
                onChange={(e) => setInviteInput(e.target.value)}
                placeholder="הדבק כאן את הקישור או את הודעת הוואטסאפ שקיבלת..."
                className="block w-full min-w-0 rounded-2xl border border-hairline bg-card/80 p-3.5 text-base text-ink placeholder:text-ink-muted transition-colors focus:border-brand focus:bg-card focus:outline-none sm:text-sm"
              />
            </div>

            {error && (
              <p
                id="onboarding-error"
                role="alert"
                className="rounded-2xl bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
              >
                {error}
              </p>
            )}

            <button
              id="onboarding-join-submit"
              type="submit"
              className="liquid-brand-btn flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold"
            >
              <Link2 className="h-4 w-4" />
              <span>המשך להצטרפות לכספת</span>
            </button>
          </form>
        )}

        {/* Security Assurance Box */}
        <div className="mt-6 space-y-1.5 rounded-[22px] border border-hairline/80 bg-card/65 p-3.5 text-xs text-ink-secondary backdrop-blur-sm">
          <div className="flex items-center gap-1.5 font-semibold text-brand">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>פרטיות מלאה בין משפחות</span>
          </div>
          <p className="leading-relaxed text-[11px] text-ink-muted">
            לכל משפחה כספת מבודדת לחלוטין עם הצפנת AES-256-GCM לקודים, PIN
            והערות. תוכל להזמין את בן/בת הזוג בוואטסאפ מיד לאחר ההקמה.
          </p>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-hairline/70 pt-4 text-xs text-ink-muted">
          <div className="flex items-center gap-3">
            <Link href="/privacy" className="hover:text-brand hover:underline">
              פרטיות
            </Link>
            <Link href="/terms" className="hover:text-brand hover:underline">
              תנאי שימוש
            </Link>
          </div>
          {isLiveMode && (
            <SignOutButton label="החלף חשבון Google" className="text-xs" />
          )}
          {!isLiveMode && (
            <Link
              href="/"
              className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>חזרה לדמו</span>
            </Link>
          )}
        </div>
      </section>
    </main>
  );
}
