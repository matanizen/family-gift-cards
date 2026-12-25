"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { useScrollChrome } from "@/hooks/useScrollChrome";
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
  // Issue #70: shrink on scroll down (labels collapse, capsule narrows),
  // restore on scroll up. Buttons keep the 44px floor in both states and
  // labels stay in the accessibility tree while visually collapsed.
  // Focus inside (keyboard nav) holds it expanded.
  const [focusWithin, setFocusWithin] = useState(false);
  const { compact, scrolled, instant } = useScrollChrome(focusWithin);

  return (
    <>
      {/* Scroll-edge fade above the dock: content dissolves under the
          floating chrome instead of hitting a hard edge. */}
      <div
        aria-hidden="true"
        data-visible={scrolled}
        className="scroll-edge-fade scroll-edge-fade--bottom pointer-events-none fixed inset-x-0 bottom-0 z-30 h-24 lg:hidden"
      />
      <nav
        aria-label="ניווט תחתון"
        data-scroll-chrome={compact ? "compact" : "expanded"}
        data-instant={instant}
        onFocus={(e) => {
          // Keyboard focus only: a tap focusing a tab button must not
          // expand the dock mid tab-switch (layout animation fighting
          // the gliding indicator reads as a stuck animation).
          if ((e.target as HTMLElement).matches(":focus-visible")) {
            setFocusWithin(true);
          }
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setFocusWithin(false);
          }
        }}
        className="bottom-safe-float pointer-events-none fixed inset-x-0 z-40 px-4 lg:hidden"
      >
        <div
          className={`dock-shrink pointer-events-auto mx-auto flex items-center ${
            compact ? "max-w-[19rem] gap-2" : "max-w-md gap-2.5"
          }`}
        >
          {/* Floating Liquid Glass Capsule with Spring-Gliding Active Pill */}
          <div
            className={`liquid-dock flex-1 rounded-full ${
              compact ? "p-1" : "p-1.5"
            }`}
          >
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
                    className={`relative z-10 flex min-h-11 flex-col items-center justify-center rounded-full px-2 text-caption transition-[color,padding,gap] duration-300 active:scale-95 ${
                      compact ? "gap-0 py-1" : "gap-0.5 py-2"
                    } ${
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
                    <span
                      className={`chrome-collapse truncate ${
                        compact ? "max-h-0 opacity-0" : "max-h-4 opacity-100"
                      }`}
                    >
                      {label}
                    </span>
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
            className={`liquid-brand-btn flex shrink-0 items-center justify-center rounded-full text-white ${
              compact ? "h-12 w-12" : "h-14 w-14"
            }`}
          >
            <Plus className="h-6 w-6 stroke-[2.4]" />
          </button>
        </div>
      </nav>
    </>
  );
}
