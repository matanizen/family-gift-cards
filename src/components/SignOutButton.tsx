"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, LogOut } from "lucide-react";
import { clearOfflineVaultCache } from "@/lib/offline-cache";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface SignOutButtonProps {
  id?: string;
  label?: string;
  ariaLabel?: string;
  iconOnly?: boolean;
  variant?: "ghost" | "solid" | "menu";
  className?: string;
}

export function SignOutButton({
  id,
  label = "התנתק",
  ariaLabel,
  iconOnly = false,
  variant = "ghost",
  className = "",
}: SignOutButtonProps) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.signOut();
      if (error) {
        console.error("[SignOutButton] signOut failed:", error);
        setSigningOut(false);
        return;
      }
      await clearOfflineVaultCache();
      router.push("/login");
      router.refresh();
    } catch (err) {
      console.error("[SignOutButton] signOut threw:", err);
      setSigningOut(false);
    }
  };

  const baseClass = iconOnly
    ? "liquid-orb inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:text-ink disabled:opacity-60"
    : variant === "solid"
      ? "liquid-brand-btn inline-flex h-11 w-full items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold disabled:opacity-60"
      : variant === "menu"
        ? "flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-right text-sm font-medium text-danger transition-colors hover:bg-danger-soft/75 active:scale-[0.99] disabled:opacity-60"
        : "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-subtle hover:text-ink disabled:opacity-60";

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
