"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Link2,
  Lock,
  Plus,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { createHouseholdAction } from "@/app/actions/household";
import { SignOutButton } from "@/components/SignOutButton";
import {
  AlertBanner,
  FormField,
  GlassButton,
  glassButtonClassName,
  GlassInput,
  GlassPill,
  GlassTextarea,
  onTabListKeyDown,
  PageShell,
} from "@/components/ui";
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
    <PageShell>
      {hasExistingVault && (
        <div className="mb-4">
          <Link
            href="/"
            className={glassButtonClassName({
              variant: "secondary",
              size: "xs",
              className: "h-auto px-3 py-1.5",
            })}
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
          className="rounded-card shadow-raised ring-1 ring-white/50"
        />

        <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink">
          {hasExistingVault
            ? "יצירת כספת משפחתית נוספת"
            : "ברוכים הבאים לכספת המשפחתית"}
        </h1>
        <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-ink-secondary">
          {hasExistingVault
            ? "תוכל לנהל מספר כספות במקביל (למשל הכספת הביתית + כספת ההורים) ולהחליף ביניהן בלחיצה."
            : "פתחו כספת משפחתית פרטית ומוצפנת תוך שניות, או הצטרפו לכספת קיימת עם קישור הזמנה."}
        </p>

        {email && (
          <GlassPill
            dir="ltr"
            variant="subtle"
            size="sm"
            className="mt-3 px-3.5 font-mono font-normal"
          >
            {email}
          </GlassPill>
        )}
      </div>

      {!isLiveMode && (
        <AlertBanner variant="info" centered className="mt-4">
          תצוגת דמו מקומית — ניתן לבדוק את תהליך ההצטרפות והטופס כאן.
        </AlertBanner>
      )}

      {/* Smooth Liquid Glass Segmented Mode Switcher */}
      <div
        role="tablist"
        onKeyDown={onTabListKeyDown}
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
            tabIndex={mode === "create" ? 0 : -1}
            onClick={() => {
              setMode("create");
              setError(null);
            }}
            className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full py-2.5 text-xs font-semibold transition-colors duration-fast ease-house ${
              mode === "create"
                ? "text-brand-text"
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
            tabIndex={mode === "join" ? 0 : -1}
            onClick={() => {
              setMode("join");
              setError(null);
            }}
            className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full py-2.5 text-xs font-semibold transition-colors duration-fast ease-house ${
              mode === "join"
                ? "text-brand-text"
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
          <FormField
            label="שם הכספת המשפחתית"
            htmlFor="onboarding-vault-name"
            required
          >
            <GlassInput
              id="onboarding-vault-name"
              type="text"
              required
              maxLength={80}
              value={vaultName}
              onChange={(e) => setVaultName(e.target.value)}
              placeholder="למשל: הכספת של משפחת כהן"
            />
          </FormField>

          <FormField
            label="השם שלך בכספת"
            htmlFor="onboarding-display-name"
            required
          >
            <GlassInput
              id="onboarding-display-name"
              type="text"
              required
              maxLength={60}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="למשל: מתן / דנה"
            />
          </FormField>

          {error && (
            <AlertBanner id="onboarding-error" variant="error" showIcon={false}>
              {error}
            </AlertBanner>
          )}

          <GlassButton
            id="onboarding-create-submit"
            type="submit"
            variant="brand"
            size="lg"
            fullWidth
            loading={submitting}
            icon={<Sparkles className="h-4 w-4" />}
          >
            <span>
              {submitting ? "יוצר כספת מאובטחת..." : "צור כספת משפחתית חדשה"}
            </span>
          </GlassButton>
        </form>
      ) : (
        <form
          id="onboarding-join-form"
          onSubmit={handleJoinSubmit}
          className="mt-5 space-y-4"
        >
          <FormField
            label="קישור הזמנה מוואטסאפ או קוד הזמנה"
            htmlFor="onboarding-invite-input"
            required
          >
            <GlassTextarea
              id="onboarding-invite-input"
              rows={3}
              required
              value={inviteInput}
              onChange={(e) => setInviteInput(e.target.value)}
              placeholder="הדבק כאן את הקישור או את הודעת הוואטסאפ שקיבלת..."
            />
          </FormField>

          {error && (
            <AlertBanner id="onboarding-error" variant="error" showIcon={false}>
              {error}
            </AlertBanner>
          )}

          <GlassButton
            id="onboarding-join-submit"
            type="submit"
            variant="brand"
            size="lg"
            fullWidth
            icon={<Link2 className="h-4 w-4" />}
          >
            <span>המשך להצטרפות לכספת</span>
          </GlassButton>
        </form>
      )}

      {/* Security Assurance Box */}
      <div className="mt-6 space-y-1.5 rounded-card border border-hairline/80 bg-card-solid shadow-card p-3.5 text-xs text-ink-secondary">
        <div className="flex items-center gap-1.5 font-semibold text-brand-text">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>פרטיות מלאה בין משפחות</span>
        </div>
        <p className="text-caption leading-relaxed text-ink-muted">
          לכל משפחה כספת מבודדת לחלוטין עם הצפנת AES-256-GCM לקודים, PIN
          והערות. תוכל להזמין את בן/בת הזוג בוואטסאפ מיד לאחר ההקמה.
        </p>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-hairline/70 pt-4 text-xs text-ink-muted">
        <div className="flex items-center gap-3">
          <Link href="/privacy" className="hover:text-brand-text hover:underline">
            פרטיות
          </Link>
          <Link href="/terms" className="hover:text-brand-text hover:underline">
            תנאי שימוש
          </Link>
        </div>
        {isLiveMode && (
          <SignOutButton label="החלף חשבון Google" className="text-xs" />
        )}
        {!isLiveMode && (
          <Link
            href="/"
            className="inline-flex items-center gap-1 font-semibold text-brand-text hover:underline"
          >
            <Lock className="h-3.5 w-3.5" />
            <span>חזרה לדמו</span>
          </Link>
        )}
      </div>
    </PageShell>
  );
}
