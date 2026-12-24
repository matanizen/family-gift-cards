"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  CheckCircle2,
  Lock,
  Shield,
  ShieldCheck,
  Users,
} from "lucide-react";
import { acceptHouseholdInviteAction } from "@/app/actions/household";
import { GoogleSignInButton } from "@/components/GoogleSignInButton";
import { SignOutButton } from "@/components/SignOutButton";
import {
  AlertBanner,
  FormField,
  GlassButton,
  glassButtonClassName,
  GlassInput,
  GlassPill,
  PageShell,
} from "@/components/ui";
import type { HouseholdEncryptionMode } from "@/lib/auth";
import {
  extractVaultKeyFromWindowHash,
  hasPendingInviteVaultKey,
  stashPendingInviteVaultKey,
} from "@/lib/crypto/e2ee-keystore";
import { buildSanitizedJoinLocation } from "@/lib/invite-utils";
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

  // Immediately strip any hash fragment (even malformed/truncated `#vk=...`)
  // and any `?vk=...` query parameter from the address bar and history on mount.
  // If a valid legacy `#vk=<key>` was present, stash it briefly in tab-scoped
  // `sessionStorage` with a 10-minute TTL before stripping.
  useEffect(() => {
    const fragmentKey = householdId ? extractVaultKeyFromWindowHash() : null;
    if (fragmentKey && householdId) {
      stashPendingInviteVaultKey(householdId, fragmentKey);
    }

    try {
      const { cleanedUrl, changed } = buildSanitizedJoinLocation(
        window.location.pathname,
        window.location.search,
        window.location.hash
      );
      if (changed) {
        window.history.replaceState(null, "", cleanedUrl);
      }
    } catch {
      // Ignore history restrictions
    }

    if (!householdId) return;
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
    <PageShell>
      <div className="flex flex-col items-center text-center">
        <Image
          src="/icons/icon-192.png"
          alt="הכספת המשפחתית"
          width={68}
          height={68}
          priority
          className="rounded-3xl shadow-lg ring-1 ring-white/50"
        />

        <GlassPill variant="brand" size="sm" className="mt-4">
          <Users className="h-3.5 w-3.5" />
          <span>הזמנה לכספת משפחתית</span>
        </GlassPill>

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
            <GlassPill variant="subtle" size="xs">
              <Shield className="h-3 w-3 text-brand" />
              הרשאת מנהל
            </GlassPill>
          )}
          {encryptionMode === "e2ee" && (
            <GlassPill variant="brand" size="xs">
              <Lock className="h-3 w-3" />
              {hasEmbeddedKey
                ? "מוצפן מקצה לקצה • מפתח פתיחה מצורף"
                : "מוצפן מקצה לקצה"}
            </GlassPill>
          )}
          <span>בתוקף עד {formatShortHebrewDate(expiresAt)}</span>
        </div>
      </div>

      {!isLiveMode ? (
        <div className="mt-6 space-y-3">
          <AlertBanner variant="info" className="p-3.5">
            מצב דמו מקומי — קישורי הזמנה פועלים בסביבת Supabase חיה.
          </AlertBanner>
          <Link
            href="/"
            className={glassButtonClassName({ variant: "brand", fullWidth: true })}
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

          <FormField
            label="השם שלך בכספת"
            htmlFor="join-display-name"
            required
          >
            <GlassInput
              id="join-display-name"
              type="text"
              required
              maxLength={60}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="למשל: דנה"
            />
          </FormField>

          {error && (
            <AlertBanner variant="error" showIcon={false}>
              {error}
            </AlertBanner>
          )}

          <GlassButton
            id="join-accept-button"
            type="submit"
            variant="brand"
            size="lg"
            fullWidth
            loading={joining}
            icon={<CheckCircle2 className="h-4 w-4" />}
          >
            <span>
              {joining ? "מצטרף לכספת..." : `הצטרף אל "${householdName}"`}
            </span>
          </GlassButton>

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
        <span>
          כספת פרטית ומבודדת — רק בני המשפחה המאושרים רואים את הפריטים
        </span>
      </div>
    </PageShell>
  );
}
