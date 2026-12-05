"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface SignOutButtonProps {
  label?: string;
  variant?: "ghost" | "solid";
  className?: string;
}

export function SignOutButton({
  label = "התנתק",
  variant = "ghost",
  className = "",
}: SignOutButtonProps) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      const supabase = createSupabaseBrowserClient();
      await supabase.auth.signOut();
    } finally {
      router.push("/login");
      router.refresh();
    }
  };

  const baseClass =
    variant === "solid"
      ? "inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-brand px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
      : "inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-subtle hover:text-ink disabled:opacity-60";

  return (
    <button
      id="sign-out-button"
      type="button"
      disabled={signingOut}
      onClick={handleSignOut}
      className={`${baseClass} ${className}`}
    >
      <LogOut className="h-4 w-4 shrink-0" />
      <span>{signingOut ? "מתנתק..." : label}</span>
    </button>
  );
}
