"use client";

import Image from "next/image";
import {
  Bell,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  Users,
  type LucideIcon,
} from "lucide-react";
import { SignOutButton } from "@/components/SignOutButton";
import type { VaultNavTab } from "@/hooks/useVaultFilters";
import type { FamilyMember, HouseholdSummary } from "@/lib/auth";
import { SERVICE_UNAVAILABLE_MESSAGE } from "@/lib/service-unavailable";

export interface VaultNavItem {
  id: VaultNavTab;
  label: string;
  icon: LucideIcon;
}

export interface VaultDesktopSidebarProps {
  navItems: VaultNavItem[];
  activeTab: VaultNavTab;
  activeNavIndex: number;
  searchQuery: string;
  expiryAlertCount: number;
  isLiveMode: boolean;
  isAdmin: boolean;
  isRefreshing: boolean;
  currentMember: FamilyMember | null;
  households: HouseholdSummary[];
  onNavigateTab: (id: VaultNavTab) => void;
  onAddNew: () => void;
  onOpenExpiry: () => void;
  onOpenShortcut: () => void;
  onOpenSettings: () => void;
  onOpenMembers: () => void;
  onManualRefresh: () => void;
}

export function VaultDesktopSidebar({
  navItems,
  activeTab,
  activeNavIndex,
  searchQuery,
  expiryAlertCount,
  isLiveMode,
  isAdmin,
  isRefreshing,
  currentMember,
  households,
  onNavigateTab,
  onAddNew,
  onOpenExpiry,
  onOpenShortcut,
  onOpenSettings,
  onOpenMembers,
  onManualRefresh,
}: VaultDesktopSidebarProps) {
  return (
    <aside className="glass-nav-rail hidden lg:sticky lg:top-4 lg:my-4 lg:mr-4 lg:flex lg:h-[calc(100dvh-2rem)] lg:w-68 lg:overflow-y-auto lg:shrink-0 lg:flex-col lg:justify-between lg:rounded-sheet lg:p-5">
      <div>
        <div className="flex items-center gap-3 px-1">
          <Image
            src="/icons/icon-192.png"
            alt="הכספת המשפחתית"
            width={42}
            height={42}
            className="rounded-control shadow-card ring-1 ring-white/50"
          />
          <div>
            <div className="text-base type-title tracking-tight text-ink">
              הכספת המשפחתית
            </div>
            <div className="text-xs text-ink-muted">
              שוברי מתנה, זיכויים ומסמכים
            </div>
          </div>
        </div>

        <button
          id="desktop-add-button"
          type="button"
          onClick={onAddNew}
          className="liquid-brand-btn mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-control text-sm font-semibold text-white"
        >
          <Plus className="h-4.5 w-4.5" />
          הוספה חדשה
        </button>

        <nav aria-label="ניווט ראשי" className="mt-5 space-y-1">
          <div className="relative grid grid-rows-3 gap-1.5">
            <span
              aria-hidden="true"
              className="liquid-tab-indicator pointer-events-none absolute inset-x-0 top-0 h-11 rounded-control"
              style={{
                transform: `translate3d(0, calc(${Math.max(0, activeNavIndex)} * (100% + 6px)), 0)`,
                opacity: activeNavIndex >= 0 ? 1 : 0,
              }}
            />
            {navItems.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id && !searchQuery;
              return (
                <button
                  key={id}
                  id={`desktop-nav-${id}`}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => onNavigateTab(id)}
                  className={`relative z-10 flex h-11 w-full items-center gap-3 rounded-control px-4 text-sm transition-colors duration-base ease-house ${
                    active
                      ? "type-action text-brand-text"
                      : "type-body text-ink-secondary hover:bg-subtle/60 hover:text-ink"
                  }`}
                >
                  <Icon
                    fill={active ? "currentColor" : "none"}
                    className={`h-4.5 w-4.5 transition-transform duration-base ease-house ${
                      active ? "scale-110" : "scale-100"
                    }`}
                  />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          <div className="my-3 h-px bg-hairline/80" />
          <div className="px-4 pb-1 text-caption font-medium tracking-wide text-ink-muted">
            כלים וניהול
          </div>

          <button
            id="desktop-expiry-reminders-button"
            type="button"
            onClick={onOpenExpiry}
            className="flex w-full items-center justify-between gap-2 rounded-control px-4 py-2.5 text-sm type-body text-ink-secondary transition-colors duration-fast ease-house hover:bg-subtle hover:text-ink"
          >
            <span className="flex items-center gap-3">
              <Bell className="h-4.5 w-4.5" />
              <span>תזכורות תפוגה</span>
            </span>
            {expiryAlertCount > 0 && (
              <span className="rounded-full bg-gold-soft px-2 py-0.5 text-caption font-bold text-gold tabular-nums">
                {expiryAlertCount}
              </span>
            )}
          </button>

          <button
            id="desktop-shortcut-button"
            type="button"
            onClick={onOpenShortcut}
            className="flex w-full items-center gap-3 rounded-control px-4 py-2.5 text-sm type-body text-ink-secondary transition-colors duration-fast ease-house hover:bg-subtle hover:text-ink"
          >
            <Smartphone className="h-4.5 w-4.5" />
            <span>שיתוף מהאייפון</span>
          </button>

          <button
            id="desktop-settings-button"
            type="button"
            onClick={onOpenSettings}
            className="flex w-full items-center gap-3 rounded-control px-4 py-2.5 text-sm type-body text-ink-secondary transition-colors duration-fast ease-house hover:bg-subtle hover:text-ink"
          >
            <Settings className="h-4.5 w-4.5" />
            <span>הגדרות וגיבוי</span>
          </button>

          {isLiveMode && isAdmin && (
            <button
              id="desktop-family-members-button"
              type="button"
              onClick={onOpenMembers}
              className="flex w-full items-center gap-3 rounded-control px-4 py-2.5 text-sm type-body text-ink-secondary transition-colors duration-fast ease-house hover:bg-subtle hover:text-ink"
            >
              <Users className="h-4.5 w-4.5" />
              <span>חברי המשפחה והזמנות</span>
            </button>
          )}
        </nav>
      </div>

      {/* Account / Security Status Footer */}
      {isLiveMode && currentMember ? (
        <div className="rounded-card border border-hairline bg-card-solid shadow-card p-3.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 font-semibold text-brand-text">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span className="truncate">שלום, {currentMember.displayName}</span>
            </div>
            <button
              id="desktop-sync-button"
              type="button"
              onClick={onManualRefresh}
              aria-label="רענן נתונים"
              title="רענן נתונים"
              className="control-orb flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-muted hover:text-brand-text"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin text-brand-text" : ""}`}
              />
            </button>
          </div>
          <div
            dir="ltr"
            className="mt-1 truncate text-right font-mono text-caption text-ink-muted"
          >
            {currentMember.email}
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="mt-2 flex w-full items-center justify-between gap-2 rounded-control bg-card/80 px-2.5 py-1 text-caption font-semibold text-ink-secondary transition-colors duration-fast ease-house hover:text-brand-text"
          >
            <span className="truncate">{currentMember.householdName}</span>
            {households.length > 1 && (
              <span className="shrink-0 rounded-full bg-brand-soft px-1.5 py-0.5 text-caption text-brand-text tabular-nums">
                {households.length}
              </span>
            )}
          </button>
          <div className="mt-2.5 border-t border-hairline pt-2">
            <SignOutButton
              id="desktop-sign-out-button"
              label="התנתק מהחשבון"
              className="w-full justify-start rounded-control px-2 py-1"
            />
          </div>
        </div>
      ) : (
        <div className="rounded-card border border-hairline bg-card-solid shadow-card p-3.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-brand-text">
            <ShieldCheck className="h-4 w-4" />
            מצב תצוגת דמו מקומית
          </div>
          <p className="mt-1.5 leading-relaxed text-ink-secondary">
            {SERVICE_UNAVAILABLE_MESSAGE}
          </p>
        </div>
      )}
    </aside>
  );
}
