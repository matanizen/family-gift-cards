"use client";

import { Plus } from "lucide-react";
import type { VaultNavItem } from "@/components/vault/VaultDesktopSidebar";
import type { VaultNavTab } from "@/hooks/useVaultFilters";

export interface VaultBottomDockProps {
  navItems: VaultNavItem[];
  activeTab: VaultNavTab;
  activeNavIndex: number;
  searchQuery: string;
  onNavigateTab: (id: VaultNavTab) => void;
  onAddNew: () => void;
}

export function VaultBottomDock({
  navItems,
  activeTab,
  activeNavIndex,
  searchQuery,
  onNavigateTab,
  onAddNew,
}: VaultBottomDockProps) {
  return (
    <nav
      aria-label="ניווט תחתון"
      className="bottom-safe-float pointer-events-none fixed inset-x-0 z-40 px-4 lg:hidden"
    >
      <div className="pointer-events-auto mx-auto flex max-w-md items-center gap-2.5">
        {/* Floating Liquid Glass Capsule with Spring-Gliding Active Pill */}
        <div className="liquid-dock flex-1 rounded-full p-1.5">
          <div className="relative grid grid-cols-3">
            <span
              aria-hidden="true"
              className="liquid-tab-indicator pointer-events-none absolute inset-y-0 right-0 w-1/3 rounded-full"
              style={{
                transform: `translate3d(${Math.max(0, activeNavIndex) * -100}%, 0, 0)`,
                opacity: activeNavIndex >= 0 ? 1 : 0,
              }}
            />
            {navItems.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id && !searchQuery;
              return (
                <button
                  key={id}
                  id={`mobile-nav-${id}`}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => onNavigateTab(id)}
                  className={`relative z-10 flex flex-col items-center justify-center gap-0.5 rounded-full px-2 py-2 text-caption transition-colors duration-200 active:scale-95 ${
                    active
                      ? "font-semibold text-brand-text"
                      : "font-medium text-ink-secondary hover:text-ink"
                  }`}
                >
                  <Icon
                    className={`h-4.5 w-4.5 transition-transform duration-300 ${
                      active ? "-translate-y-0.5 scale-110" : "scale-100"
                    }`}
                  />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Detached Circular Ocean Blue Liquid Glass "+" Orb */}
        <button
          id="mobile-add-button"
          type="button"
          onClick={onAddNew}
          aria-label="הוספה חדשה"
          className="liquid-brand-btn flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-white"
        >
          <Plus className="h-6 w-6 stroke-[2.4]" />
        </button>
      </div>
    </nav>
  );
}
