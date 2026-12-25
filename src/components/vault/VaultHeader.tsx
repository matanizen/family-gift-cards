"use client";

import { useState } from "react";
import Image from "next/image";
import { Bell, Search, X } from "lucide-react";
import { MobileHeaderMenu } from "@/components/MobileHeaderMenu";
import { useScrollChrome } from "@/hooks/useScrollChrome";
import type { VaultNavTab } from "@/hooks/useVaultFilters";
import type { FamilyMember, HouseholdSummary } from "@/lib/auth";

export interface VaultHeaderProps {
  pageTitle: string;
  activeTab: VaultNavTab;
  tabTransitionDir: "forward" | "backward" | "none";
  searchQuery: string;
  expiryAlertCount: number;
  isLiveMode: boolean;
  isAdmin: boolean;
  isOffline: boolean;
  isRefreshing: boolean;
  currentMember: FamilyMember | null;
  households: HouseholdSummary[];
  onSearchChange: (value: string) => void;
  onOpenExpiry: () => void;
  onManualRefresh: () => void;
  onOpenShortcut: () => void;
  onOpenMembers: () => void;
  onOpenSettings: () => void;
}

export function VaultHeader({
  pageTitle,
  activeTab,
  tabTransitionDir,
  searchQuery,
  expiryAlertCount,
  isLiveMode,
  isAdmin,
  isOffline,
  isRefreshing,
  currentMember,
  households,
  onSearchChange,
  onOpenExpiry,
  onManualRefresh,
  onOpenShortcut,
  onOpenMembers,
  onOpenSettings,
}: VaultHeaderProps) {
  // Issue #70: floating capsule that shrinks on scroll down and restores
  // on scroll up. Focus anywhere inside (search, bell, menu) holds it
  // expanded so it never shrinks under the user's hands / keyboard.
  const [focusWithin, setFocusWithin] = useState(false);
  const { compact, scrolled, instant } = useScrollChrome(focusWithin);

  return (
    <header
      data-scroll-chrome={compact ? "compact" : "expanded"}
      data-instant={instant}
      onFocus={(e) => {
        // Only keyboard/text-entry focus holds the chrome expanded;
        // a tap that merely focuses a button must not trigger the
        // expansion animation under the user's finger.
        if ((e.target as HTMLElement).matches(":focus-visible")) {
          setFocusWithin(true);
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setFocusWithin(false);
        }
      }}
      className="vault-header sticky top-0 z-[45] px-3 lg:px-8"
    >
      <div
        className={`chrome-capsule relative mx-auto flex max-w-4xl flex-col rounded-[28px] px-4 lg:flex-row lg:items-center lg:justify-between lg:gap-4 lg:rounded-full ${
          compact
            ? "gap-1.5 py-1.5 lg:py-1.5"
            : "gap-2.5 py-2.5 lg:py-3"
        }`}
      >
        {/* Scroll-edge fade under the capsule, replacing the old hard
            border-b. Decorative only; follows the capsule as it shrinks. */}
        <div
          aria-hidden="true"
          data-visible={scrolled}
          className="scroll-edge-fade scroll-edge-fade--top absolute inset-x-8 -bottom-5 -z-10 h-5"
        />
        {/* Top Row: Brand/Title + Clean 2-Orb Action Cluster (Mobile) */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Image
              src="/icons/icon-192.png"
              alt="הכספת המשפחתית"
              width={34}
              height={34}
              className={`shrink-0 rounded-2xl shadow-sm ring-1 ring-white/50 transition-all duration-300 lg:hidden ${
                compact ? "h-7 w-7" : "h-[34px] w-[34px]"
              }`}
            />
            <div className="min-w-0">
              <h1
                key={searchQuery ? "search" : activeTab}
                className={`truncate font-bold leading-tight tracking-tight text-ink transition-[font-size] duration-300 lg:text-2xl ${
                  compact ? "text-base" : "text-lg"
                } ${
                  tabTransitionDir !== "none" || searchQuery
                    ? "animate-tab-panel-in"
                    : ""
                }`}
              >
                {pageTitle}
              </h1>
              <p
                className={`chrome-collapse truncate text-caption text-ink-muted lg:hidden ${
                  compact ? "max-h-0 opacity-0" : "max-h-4 opacity-100"
                }`}
              >
                {isLiveMode && currentMember
                  ? `${currentMember.householdName} • ${currentMember.displayName}`
                  : "תצוגת דמו"}
              </p>
            </div>
          </div>

          {/* Mobile Floating Glass Orbs (Reminders Bell + Liquid Glass Menu Dropdown) */}
          <div className="flex shrink-0 items-center gap-2 lg:hidden">
            <button
              id="mobile-expiry-reminders-button"
              type="button"
              onClick={onOpenExpiry}
              aria-label="תזכורות תפוגה"
              className="control-orb relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:text-brand-text"
            >
              <Bell className="h-4.5 w-4.5" />
              {expiryAlertCount > 0 && (
                <span className="absolute -top-0.5 -left-0.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-gold-solid px-1 text-caption font-bold text-white shadow-xs tabular-nums">
                  {expiryAlertCount}
                </span>
              )}
            </button>

            <MobileHeaderMenu
              isLiveMode={isLiveMode}
              isAdmin={isAdmin}
              isOffline={isOffline}
              isRefreshing={isRefreshing}
              currentMember={currentMember}
              households={households}
              onManualRefresh={onManualRefresh}
              onOpenShortcut={onOpenShortcut}
              onOpenMembers={onOpenMembers}
              onOpenSettings={onOpenSettings}
            />
          </div>
        </div>

        {/* Floating Pill Liquid Glass Search Bubble */}
        <div className="relative w-full lg:max-w-sm">
          <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <input
            id="global-search-input"
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="חיפוש חנות, ביטוח, קוד, סניף..."
            className="control-pill h-11 w-full rounded-full pr-10 pl-11 text-base text-ink placeholder:text-ink-muted transition-all sm:text-sm"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="נקה חיפוש"
              onClick={() => onSearchChange("")}
              className="absolute left-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-ink-secondary hover:text-ink"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink-muted/20">
                <X className="h-3.5 w-3.5" />
              </span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
