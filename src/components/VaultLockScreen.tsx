"use client";

import { useState } from "react";
import Image from "next/image";
import {
  ArrowLeftRight,
  Eye,
  EyeOff,
  Home,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Unlock,
} from "lucide-react";
import { switchHouseholdAction } from "@/app/actions/household";
import { SignOutButton } from "@/components/SignOutButton";
import { onTabListKeyDown } from "@/components/ui/keyboardPatterns";
import type {
  FamilyMember,
  HouseholdE2eeMetadata,
  HouseholdSummary,
} from "@/lib/auth";
import {
  unlockVaultWithPassphrase,
  unlockVaultWithRecoveryKey,
} from "@/lib/crypto/e2ee-client";
import { saveHouseholdVaultKey } from "@/lib/crypto/e2ee-keystore";
import {
  clearOfflinePagesCache,
  reloadToAppPath,
} from "@/lib/offline-cache";

interface VaultLockScreenProps {
  currentMember: FamilyMember;
  e2eeMetadata: HouseholdE2eeMetadata;
  households?: HouseholdSummary[];
  onUnlocked: (vaultKey: CryptoKey) => void;
}

const INPUT_CLASS =
  "block h-11 w-full min-w-0 max-w-full appearance-none rounded-control border border-hairline bg-card/90 px-3.5 text-base text-ink placeholder:text-ink-muted transition-colors duration-fast ease-house focus:border-brand focus:bg-card sm:text-sm";

export function VaultLockScreen({
  currentMember,
  e2eeMetadata,
  households = [],
  onUnlocked,
}: VaultLockScreenProps) {
  const [mode, setMode] = useState<"passphrase" | "recovery">("passphrase");
  const [passphrase, setPassphrase] = useState("");
  const [recoveryKey, setRecoveryKey] = useState("");
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [rememberDevice, setRememberDevice] = useState(true);
  const [unlocking, setUnlocking] = useState(false);
  const [switchingHouseholdId, setSwitchingHouseholdId] = useState<string | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  const otherHouseholds = households.filter(
    (h) => h.id !== currentMember.householdId
  );

  const handleSwitchHousehold = async (target: HouseholdSummary) => {
    if (unlocking || switchingHouseholdId) return;
    setError(null);
    setSwitchingHouseholdId(target.id);
    try {
      const res = await switchHouseholdAction(target.id);
      if (res.error) {
        setError(res.error);
        setSwitchingHouseholdId(null);
        return;
      }
      await clearOfflinePagesCache();
      reloadToAppPath("/");
    } catch {
      setError("החלפת הכספת נכשלה. בדוק את החיבור ונסה שוב.");
      setSwitchingHouseholdId(null);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unlocking || switchingHouseholdId) return;
    setError(null);
    setUnlocking(true);

    try {
      const result =
        mode === "passphrase"
          ? await unlockVaultWithPassphrase({
              householdId: currentMember.householdId,
              passphrase,
              bundle: e2eeMetadata,
            })
          : await unlockVaultWithRecoveryKey({
              householdId: currentMember.householdId,
              recoveryKey,
              bundle: e2eeMetadata,
            });

      if (rememberDevice) {
        await saveHouseholdVaultKey(
          currentMember.householdId,
          result.vaultKey,
          currentMember.email
        );
      }

      setPassphrase("");
      setRecoveryKey("");
      onUnlocked(result.vaultKey);
    } catch {
      setError(
        mode === "passphrase"
          ? "סיסמת הכספת שגויה. נסה שוב או השתמש במפתח השחזור."
          : "מפתח השחזור אינו תקין. בדוק את 24 התווים ונסה שוב."
      );
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="pt-safe pb-safe flex min-h-dvh items-center justify-center safe-inline-4 py-10 outline-none"
    >
      <section className="surface-card w-full max-w-md rounded-sheet p-6 sm:p-8">
        <div className="flex flex-col items-center text-center">
          <div className="relative">
            <Image
              src="/icons/icon-192.png"
              alt="הכספת המשפחתית"
              width={68}
              height={68}
              priority
              className="rounded-card shadow-raised ring-1 ring-white/50"
            />
            <div className="absolute -bottom-1 -left-1 flex h-7 w-7 items-center justify-center rounded-full bg-brand-solid text-white shadow-raised ring-2 ring-card">
              <Lock className="h-3.5 w-3.5" />
            </div>
          </div>

          <h1 className="mt-4 text-xl font-bold tracking-tight text-ink">
            {currentMember.householdName} נעולה
          </h1>
          <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-ink-secondary">
            כספת זו מוגנת ב<strong>הצפנה מקצה לקצה (Zero-Knowledge)</strong>.
            הזן את סיסמת הכספת המשפחתית כדי לפענח את הפריטים במכשיר זה.
          </p>
        </div>

        {/* Mode Switcher: Passphrase vs Recovery Key */}
        <div
          role="tablist"
          onKeyDown={onTabListKeyDown}
          aria-label="שיטת פתיחת הכספת"
          className="mt-5 rounded-full bg-subtle/85 p-1"
        >
          <div className="relative grid grid-cols-2">
            <span
              aria-hidden="true"
              className="liquid-tab-indicator pointer-events-none absolute inset-y-0 right-0 w-1/2 rounded-full"
              style={{
                transform: `translate3d(${mode === "passphrase" ? 0 : -100}%, 0, 0)`,
              }}
            />
            <button
              id="unlock-tab-passphrase"
              type="button"
              role="tab"
              aria-selected={mode === "passphrase"}
              tabIndex={mode === "passphrase" ? 0 : -1}
              onClick={() => {
                setMode("passphrase");
                setError(null);
              }}
              className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-semibold transition-colors duration-fast ease-house ${
                mode === "passphrase"
                  ? "text-brand-text"
                  : "text-ink-secondary hover:text-ink"
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              <span>סיסמת כספת</span>
            </button>
            <button
              id="unlock-tab-recovery"
              type="button"
              role="tab"
              aria-selected={mode === "recovery"}
              tabIndex={mode === "recovery" ? 0 : -1}
              onClick={() => {
                setMode("recovery");
                setError(null);
              }}
              className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-semibold transition-colors duration-fast ease-house ${
                mode === "recovery"
                  ? "text-brand-text"
                  : "text-ink-secondary hover:text-ink"
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>מפתח שחזור</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleUnlock} className="mt-5 space-y-4">
          {mode === "passphrase" ? (
            <div>
              <label
                htmlFor="vault-unlock-passphrase"
                className="mb-1.5 block text-xs font-semibold text-ink-secondary"
              >
                סיסמת הכספת המשפחתית
              </label>
              <div className="relative">
                <input
                  id="vault-unlock-passphrase"
                  type={showPassphrase ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "vault-unlock-error" : undefined}
                  placeholder="הזן סיסמת כספת..."
                  className={`${INPUT_CLASS} pl-11`}
                />
                <button
                  type="button"
                  aria-pressed={showPassphrase}
                  onClick={() => setShowPassphrase((v) => !v)}
                  aria-label={showPassphrase ? "הסתר סיסמה" : "הצג סיסמה"}
                  className="absolute left-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-ink-muted hover:text-ink"
                >
                  {showPassphrase ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          ) : (
            <div>
              <label
                htmlFor="vault-unlock-recovery"
                className="mb-1.5 block text-xs font-semibold text-ink-secondary"
              >
                מפתח שחזור (24 תווים)
              </label>
              <input
                id="vault-unlock-recovery"
                type="text"
                dir="ltr"
                required
                value={recoveryKey}
                onChange={(e) => setRecoveryKey(e.target.value)}
                autoComplete="off"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "vault-unlock-error" : undefined}
                placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                className={`${INPUT_CLASS} font-mono text-left uppercase`}
              />
            </div>
          )}

          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-xs text-ink-secondary">
            <input
              type="checkbox"
              checked={rememberDevice}
              onChange={(e) => setRememberDevice(e.target.checked)}
              className="h-4 w-4 rounded-control border-hairline accent-brand"
            />
            <span>זכור מפתח מאובטח במכשיר זה (לפתיחה מהירה באייפון)</span>
          </label>

          {error && (
            <p
              id="vault-unlock-error"
              role="alert"
              className="rounded-control bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
            >
              {error}
            </p>
          )}

          <button
            id="vault-unlock-submit"
            type="submit"
            disabled={unlocking || switchingHouseholdId !== null}
            className="liquid-brand-btn flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold disabled:opacity-60"
          >
            {unlocking ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Unlock className="h-4 w-4" />
            )}
            <span>{unlocking ? "מפענח את הכספת..." : "פתח את הכספת"}</span>
          </button>
        </form>

        {otherHouseholds.length > 0 && (
          <div
            id="lock-screen-household-switcher"
            className="mt-5 border-t border-hairline/70 pt-4"
          >
            <div className="mb-2 flex items-center gap-1.5 text-caption font-semibold text-ink-secondary">
              <ArrowLeftRight className="h-3.5 w-3.5 text-brand-text" />
              <span>החלף לכספת אחרת</span>
            </div>
            <div className="space-y-1.5">
              {otherHouseholds.map((h) => {
                const isSwitchingThis = switchingHouseholdId === h.id;
                return (
                  <button
                    key={h.id}
                    type="button"
                    disabled={unlocking || switchingHouseholdId !== null}
                    onClick={() => handleSwitchHousehold(h)}
                    className="flex w-full items-center justify-between gap-2 rounded-control border border-hairline/80 bg-card/80 px-3.5 py-2.5 text-right text-xs font-semibold text-ink transition-colors duration-fast ease-house hover:border-brand/50 hover:bg-card disabled:opacity-60"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Home className="h-3.5 w-3.5 shrink-0 text-brand-text" />
                      <span className="truncate">{h.name}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-caption font-medium text-ink-muted">
                      {h.encryptionMode === "e2ee" && (
                        <Lock className="h-3 w-3 text-brand-text" />
                      )}
                      {isSwitchingThis ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-text" />
                      ) : (
                        <span>פתח</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-5 flex items-center justify-between border-t border-hairline/70 pt-4 text-caption text-ink-muted">
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="h-3.5 w-3.5 text-brand-text" />
            <span>הפענוח מתבצע בדפדפן בלבד</span>
          </span>
          <SignOutButton label="התנתק" className="text-xs" />
        </div>
      </section>
    </main>
  );
}
