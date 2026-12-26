"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, LogOut } from "lucide-react";
import { clearActiveHouseholdCookieAction } from "@/app/actions/household";
import { unsubscribePushAction } from "@/app/actions/push";
import {
  clearAllHouseholdVaultKeys,
  clearPendingInviteVaultKey,
} from "@/lib/crypto/e2ee-keystore";
import { clearOfflineVaultCache } from "@/lib/offline-cache";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface SignOutButtonProps {
  id?: string;
  label?: string;
  ariaLabel?: string;
  iconOnly?: boolean;
  variant?: "ghost" | "solid" | "menu";
  redirectTo?: string;
  className?: string;
}

export function SignOutButton({
  id,
  label = "התנתק",
  ariaLabel,
  iconOnly = false,
  variant = "ghost",
  redirectTo,
  className = "",
}: SignOutButtonProps) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  const safeRedirect =
    redirectTo && redirectTo.startsWith("/") && !redirectTo.startsWith("//")
      ? redirectTo
      : "/login";

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      // 1. Best-effort remove this device's push subscription while session is still valid
      if (
        typeof navigator !== "undefined" &&
        "serviceWorker" in navigator &&
        "PushManager" in window
      ) {
        try {
          const reg = await navigator.serviceWorker.getRegistration("/");
          const sub = await reg?.pushManager.getSubscription();
          if (sub) {
            await unsubscribePushAction(sub.endpoint).catch(() => {});
            await sub.unsubscribe().catch(() => {});
          }
        } catch {
          // Best-effort push cleanup
        }
      }

      // 2. Clear HttpOnly active household cookie so shared devices never inherit prior vault
      await clearActiveHouseholdCookieAction().catch(() => {});

      // 3. Sign out from Supabase (fall back to local scope if offline/network error)
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.signOut();
      if (error) {
        console.warn("[SignOutButton] Global signOut failed, falling back to local:", error);
        await supabase.auth.signOut({ scope: "local" }).catch(() => {});
      }
    } catch (err) {
      console.error("[SignOutButton] signOut threw:", err);
    } finally {
      // 4. Wipe all local secrets (keep stashed invite key only when switching accounts on /join/)
      if (!safeRedirect.startsWith("/join/")) {
        clearPendingInviteVaultKey();
      }
      await Promise.allSettled([
        clearAllHouseholdVaultKeys(),
        clearOfflineVaultCache(),
      ]);
      router.push(safeRedirect);
      router.refresh();
    }
  };

  const baseClass = iconOnly
    ? "control-orb inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:text-ink disabled:opacity-60"
    : variant === "solid"
      ? "liquid-brand-btn inline-flex h-11 w-full items-center justify-center gap-2 rounded-control px-4 text-sm font-semibold disabled:opacity-60"
      : variant === "menu"
        ? "flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-right text-sm font-medium text-danger transition-colors duration-fast ease-house hover:bg-danger-soft/70 active:scale-[0.99] disabled:opacity-60"
        : "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors duration-fast ease-house hover:bg-subtle hover:text-ink disabled:opacity-60";

  return (
    <button
      id={id}
      type="button"
      role={variant === "menu" ? "menuitem" : undefined}
      disabled={signingOut}
      aria-label={ariaLabel ?? (iconOnly ? "התנתק מהחשבון" : undefined)}
      title={iconOnly ? "התנתק מהחשבון" : undefined}
      onClick={handleSignOut}
      className={`${baseClass} ${className}`}
    >
      {signingOut ? (
        <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
      ) : (
        <LogOut className="h-4 w-4 shrink-0" />
      )}
      {!iconOnly && <span>{signingOut ? "מתנתק..." : label}</span>}
    </button>
  );
}
