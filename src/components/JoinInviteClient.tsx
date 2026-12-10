"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Lock,
  Shield,
  ShieldCheck,
  Users,
} from "lucide-react";
import { acceptHouseholdInviteAction } from "@/app/actions/household";
import { GoogleSignInButton } from "@/components/GoogleSignInButton";
import { SignOutButton } from "@/components/SignOutButton";
import type { HouseholdEncryptionMode } from "@/lib/auth";
import {
  extractVaultKeyFromWindowHash,
  hasPendingInviteVaultKey,
  stashPendingInviteVaultKey,
} from "@/lib/crypto/e2ee-keystore";
import {
  clearOfflinePagesCache,
  reloadToAppPath,
} from "@/lib/offline-cache";

interface JoinInviteClientProps {
  token: string;
  householdId: string;
  householdName: string;
  encryptionMode: HouseholdEncryptionMode;
  role: "admin" | "member";
  expiresAt: string;
  isSignedIn: boolean;
  userEmail: string | null;
  defaultDisplayName: string;
  isLiveMode: boolean;
}

const INPUT_CLASS =
  "block h-11 w-full min-w-0 max-w-full appearance-none rounded-2xl border border-hairline bg-card/80 px-3.5 text-base text-ink placeholder:text-ink-muted transition-colors focus:border-brand focus:bg-card focus:outline-none sm:text-sm";

function formatShortHebrewDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("he-IL", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function JoinInviteClient({
  token,
  householdId,
  householdName,
  encryptionMode,
  role,
  expiresAt,
  isSignedIn,
  userEmail,
  defaultDisplayName,
  isLiveMode,
}: JoinInviteClientProps) {
  const [displayName, setDisplayName] = useState(defaultDisplayName);
  const [joining, setJoining] = useState(false);
  const [hasEmbeddedKey, setHasEmbeddedKey] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Capture `#vk=<key>` fragment locally (never sent to server!) so E2EE
  // spouses auto-unlock after Google OAuth without typing the passphrase.
  // Keep `#vk=` in the URL until join completes so iPhone users opening the
  // invite inside WhatsApp's in-app browser can tap "Open in Safari" cleanly.
  useEffect(() => {
    if (!householdId) return;
    const fragmentKey = extractVaultKeyFromWindowHash();
    if (fragmentKey) {
      stashPendingInviteVaultKey(householdId, fragmentKey);
    }
    const keyAvailable =
      Boolean(fragmentKey) || hasPendingInviteVaultKey(householdId);
    if (!keyAvailable) return;

    let active = true;
    queueMicrotask(() => {
      if (active) setHasEmbeddedKey(true);
    });
    return () => {
      active = false;
    };
  }, [householdId]);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (joining) return;
    setError(null);

    const trimmed = displayName.trim();
    if (!trimmed) {
      setError("יש להזין את השם שלך לתצוגה בכספת.");
      return;
    }

    setJoining(true);
    try {
      const res = await acceptHouseholdInviteAction({
        token,
        displayName: trimmed,
      });
      if (res.error) {
        setError(res.error);
        return;
      }
      // Strip `#vk=` fragment from browser history right before navigating home
      try {
        if (window.location.hash) {
          window.history.replaceState(
            null,
            "",
            window.location.pathname + window.location.search
          );
        }
      } catch {
        // Ignore history restrictions
      }
      await clearOfflinePagesCache();
      reloadToAppPath("/");
    } catch {
      setError("שגיאת תקשורת בעת ההצטרפות. נסה שוב בעוד רגע.");
    } finally {
      setJoining(false);
    }
  };

  return (
    <main className="pt-safe pb-safe flex min-h-dvh items-center justify-center px-4 py-10">
      <section className="liquid-glass w-full max-w-md rounded-[32px] p-6 sm:p-8">
        <div className="flex flex-col items-center text-center">
          <Image
            src="/icons/icon-192.png"
            alt="הכספת המשפחתית"
            width={68}
            height={68}
            priority
            className="rounded-3xl shadow-lg ring-1 ring-white/50"
          />

          <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
            <Users className="h-3.5 w-3.5" />
            <span>הזמנה לכספת משפחתית</span>
          </div>

          <h1 className="mt-3 text-2xl font-bold tracking-tight text-ink">
            {householdName}
          </h1>

          <p className="mt-2 max-w-xs text-sm leading-relaxed text-ink-secondary">
            הוזמנת להצטרף לכספת כ
            <strong className="font-semibold text-ink">
              {role === "admin" ? "מנהל/ת משפחה" : "חבר/ת משפחה"}
            </strong>{" "}
            ולנהל יחד שוברי מתנה, זיכויים ומסמכים חשובים.
          </p>

          <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2 text-[11px] text-ink-muted">
            {role === "admin" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-subtle/85 px-2.5 py-0.5 font-semibold text-ink-secondary">
                <Shield className="h-3 w-3 text-brand" />
                הרשאת מנהל
              </span>
            )}
            {encryptionMode === "e2ee" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-0.5 font-semibold text-brand">
                <Lock className="h-3 w-3" />
                {hasEmbeddedKey
                  ? "מוצפן מקצה לקצה • מפתח פתיחה מצורף"
                  : "מוצפן מקצה לקצה"}
              </span>
            )}
            <span>בתוקף עד {formatShortHebrewDate(expiresAt)}</span>
          </div>
        </div>

        {!isLiveMode ? (
          <div className="mt-6 space-y-3">
            <div className="flex items-start gap-2 rounded-2xl bg-brand-soft/60 p-3.5 text-xs text-brand">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>מצב דמו מקומי — קישורי הזמנה פועלים בסביבת Supabase חיה.</span>
            </div>
            <Link
              href="/"
              className="liquid-brand-btn flex h-11 w-full items-center justify-center rounded-full text-sm font-semibold"
            >
              חזרה לדמו
            </Link>
          </div>
        ) : !isSignedIn ? (
          <div className="mt-6 space-y-4">
            <p className="text-center text-xs text-ink-secondary">
              התחבר עם חשבון Google שלך כדי להשלים את ההצטרפות בלחיצה אחת:
            </p>
            <GoogleSignInButton
              nextPath={`/join/${token}`}
              label="התחבר עם Google כדי להצטרף"
            />
          </div>
        ) : (
          <form onSubmit={handleJoin} className="mt-6 space-y-4">
            {userEmail && (
              <div className="rounded-2xl border border-hairline/80 bg-card/70 px-3.5 py-2.5 text-center text-xs text-ink-secondary">
                <span>מתחבר כחשבון: </span>
                <span dir="ltr" className="font-mono font-semibold text-ink">
                  {userEmail}
                </span>
              </div>
            )}

            <div>
              <label
                htmlFor="join-display-name"
                className="mb-1.5 block text-xs font-semibold text-ink-secondary"
              >
                השם שלך בכספת *
              </label>
              <input
                id="join-display-name"
                type="text"
                required
                maxLength={60}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="למשל: דנה"
                className={INPUT_CLASS}
              />
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-2xl bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
              >
                {error}
              </p>
            )}

            <button
              id="join-accept-button"
              type="submit"
              disabled={joining}
              className="liquid-brand-btn flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold disabled:opacity-60"
            >
              {joining ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              <span>
                {joining ? "מצטרף לכספת..." : `הצטרף אל "${householdName}"`}
              </span>
            </button>

            <div className="flex items-center justify-center pt-1">
              <SignOutButton
                label="החלף חשבון Google"
                redirectTo={`/join/${token}`}
                className="text-xs"
              />
            </div>
          </form>
        )}

        <div className="mt-6 flex items-center justify-center gap-1.5 text-[11px] text-ink-muted">
          <ShieldCheck className="h-3.5 w-3.5 text-brand" />
          <span>כספת פרטית ומבודדת — רק בני המשפחה המאושרים רואים את הפריטים</span>
        </div>
      </section>
    </main>
  );
}
