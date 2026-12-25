"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  Ellipsis,
  Lock,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  Users,
  X,
} from "lucide-react";
import { SignOutButton } from "@/components/SignOutButton";
import {
  focusMenuItem,
  onMenuKeyDown,
} from "@/components/ui/keyboardPatterns";
import type { FamilyMember, HouseholdSummary } from "@/lib/auth";

interface MobileHeaderMenuProps {
  isLiveMode: boolean;
  isAdmin: boolean;
  isOffline: boolean;
  isRefreshing: boolean;
  currentMember: FamilyMember | null;
  households: HouseholdSummary[];
  onManualRefresh: () => void;
  onOpenShortcut: () => void;
  onOpenMembers: () => void;
  onOpenSettings: () => void;
}

const MENU_ITEM_CLASS =
  "flex w-full items-center justify-between gap-3 rounded-control px-3 py-2.5 text-right text-sm font-medium text-ink transition-colors duration-fast ease-house hover:bg-subtle/80 active:scale-[0.99]";

export function MobileHeaderMenu({
  isLiveMode,
  isAdmin,
  isOffline,
  isRefreshing,
  currentMember,
  households,
  onManualRefresh,
  onOpenShortcut,
  onOpenMembers,
  onOpenSettings,
}: MobileHeaderMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const runAndClose = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        id="mobile-header-menu-button"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="mobile-header-dropdown"
        aria-label={open ? "סגור תפריט" : "תפריט אפשרויות"}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(e) => {
          // APG menu-button: ArrowDown opens to first item, ArrowUp to last.
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            const which = e.key === "ArrowDown" ? "first" : "last";
            requestAnimationFrame(() => focusMenuItem(menuRef.current, which));
          }
        }}
        className={`control-orb flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-control ${
          open
            ? "ring-2 ring-brand text-brand-text"
            : "text-ink-secondary hover:text-brand-text"
        }`}
      >
        {open ? (
          <X className="h-4.5 w-4.5" />
        ) : (
          <Ellipsis className="h-5 w-5" />
        )}
      </button>

      {open && (
        <>
          {/* No backdrop element: the header capsule's transform would trap a
              fixed overlay inside the header box, painting a gray rectangle
              behind the menu. Click-away is handled by the pointerdown
              listener above. */}

          {/* Floating solid dropdown popover (anchored left in RTL; solid so glass never nests inside the glass header) */}
          <div
            ref={menuRef}
            id="mobile-header-dropdown"
            role="menu"
            onKeyDown={(e) => {
              if (e.key === "Tab") setOpen(false);
              else onMenuKeyDown(e);
            }}
            aria-label="תפריט הכספת"
            className="popover-surface animate-popover-in absolute left-0 top-[calc(100%+0.6rem)] z-50 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-sheet p-2"
          >
            {/* Account & Active Household Summary Header */}
            {isLiveMode && currentMember ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => runAndClose(onOpenSettings)}
                className="flex w-full items-center justify-between gap-2.5 rounded-card bg-control px-3.5 py-2.5 text-right transition-colors duration-fast ease-house hover:bg-control/70"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-bold text-ink">
                      {currentMember.householdName}
                    </span>
                    {households.length > 1 && (
                      <span className="shrink-0 rounded-full bg-brand-soft px-1.5 py-0.5 text-caption font-bold text-brand-text tabular-nums">
                        {households.length}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-caption text-ink-muted">
                    <span className="truncate">{currentMember.displayName}</span>
                    <span aria-hidden="true">•</span>
                    <span className="inline-flex shrink-0 items-center gap-0.5 text-brand-text">
                      <Lock className="h-2.5 w-2.5" />
                      {currentMember.encryptionMode === "e2ee"
                        ? "Zero-Knowledge"
                        : "AES-256"}
                    </span>
                  </div>
                </div>
                <ChevronLeft className="h-4 w-4 shrink-0 text-ink-muted" />
              </button>
            ) : (
              <div className="flex items-center gap-2 rounded-card bg-control px-3.5 py-2.5 text-xs font-semibold text-brand-text">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>תצוגת דמו מקומית</span>
              </div>
            )}

            {/* Group 1: Quick Actions */}
            <div className="mt-1.5 space-y-0.5">
              {isLiveMode && (
                <button
                  id="mobile-sync-button"
                  type="button"
                  role="menuitem"
                  onClick={() => runAndClose(onManualRefresh)}
                  className={MENU_ITEM_CLASS}
                >
                  <span className="flex items-center gap-3">
                    <RefreshCw
                      className={`h-4 w-4 shrink-0 text-brand-text ${
                        isRefreshing ? "animate-spin" : ""
                      }`}
                    />
                    <span>סנכרן נתונים מהענן</span>
                  </span>
                </button>
              )}

              <button
                id="mobile-shortcut-button"
                type="button"
                role="menuitem"
                onClick={() => runAndClose(onOpenShortcut)}
                className={MENU_ITEM_CLASS}
              >
                <span className="flex items-center gap-3">
                  <Smartphone className="h-4 w-4 shrink-0 text-brand-text" />
                  <span>שיתוף מהאייפון (Shortcuts)</span>
                </span>
              </button>
            </div>

            <div className="my-1.5 h-px bg-hairline/80" />

            {/* Group 2: Vault & Family Management */}
            <div className="space-y-0.5">
              {isLiveMode && isAdmin && (
                <button
                  id="mobile-family-members-button"
                  type="button"
                  role="menuitem"
                  onClick={() => runAndClose(onOpenMembers)}
                  className={MENU_ITEM_CLASS}
                >
                  <span className="flex items-center gap-3">
                    <Users className="h-4 w-4 shrink-0 text-brand-text" />
                    <span>חברי משפחה והזמנות</span>
                  </span>
                  {isOffline && (
                    <span className="rounded-full bg-subtle px-2 py-0.5 text-caption text-ink-muted">
                      מקוון
                    </span>
                  )}
                </button>
              )}

              <button
                id="mobile-settings-button"
                type="button"
                role="menuitem"
                onClick={() => runAndClose(onOpenSettings)}
                className={MENU_ITEM_CLASS}
              >
                <span className="flex items-center gap-3">
                  <Settings className="h-4 w-4 shrink-0 text-brand-text" />
                  <span>הגדרות, כספות וגיבוי</span>
                </span>
              </button>
            </div>

            {/* Group 3: Account (Live Mode — separated to prevent accidental taps) */}
            {isLiveMode && (
              <>
                <div className="my-1.5 h-px bg-hairline/80" />
                <SignOutButton
                  id="mobile-sign-out-button"
                  label="התנתק מהחשבון"
                  variant="menu"
                />
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
