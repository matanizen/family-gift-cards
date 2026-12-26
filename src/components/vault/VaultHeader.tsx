"use client";

import { useEffect, useRef, useState } from "react";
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

/**
 * Mobile search morph: the search orb sits next to the expiry bell and
 * expands in place into the search pill, inside the same 44px header
 * row, so the capsule height never changes and the list never jumps.
 * The pill is anchored at the orb's position (inline-end offset =
 * menu orb 44 + gap 8 + bell orb 44 + gap 8 = 104px) and animates
 * width + offset to full row width with the house easing.
 *
 * Collapse triggers: scrolling the list (the user finished searching
 * and started browsing — this also blurs, dismissing the keyboard),
 * tapping outside the pill (blur), or Escape. The X inside the pill
 * NEVER closes it: with text it only clears the query and keeps the
 * pill open and focused for a new search; with an empty query there
 * is no X at all. Collapsing never clears the query: the filter
 * stays active, the orb shows a gold dot, and reopening restores
 * the query intact.
 */
const SEARCH_ORB_OFFSET = 104;
const SCROLL_COLLAPSE_DELTA = 48;
const OPEN_SCROLL_GUARD_MS = 500;
const QUERY_SCROLL_GUARD_MS = 300;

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
  const { compact, instant } = useScrollChrome(focusWithin);

  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const openedAtRef = useRef(0);
  const scrollAnchorRef = useRef(0);
  const queryChangedAtRef = useRef(0);

  const openSearch = () => {
    // Focus synchronously inside the tap handler: iOS only opens the
    // keyboard for focus() calls in the user-gesture call stack. The
    // input is always rendered (collapsed to orb size, transparent),
    // so it can take focus before the morph starts.
    searchInputRef.current?.focus({ preventScroll: true });
    openedAtRef.current = Date.now();
    scrollAnchorRef.current = window.scrollY;
    setSearchOpen(true);
  };

  const closeSearch = (refocusButton = false) => {
    setSearchOpen(false);
    if (refocusButton) {
      // The orb row is visibility:hidden until the fade-out finishes;
      // a hidden element cannot take focus, so wait out the morph.
      window.setTimeout(
        () => searchButtonRef.current?.focus({ preventScroll: true }),
        260,
      );
    } else {
      searchInputRef.current?.blur();
    }
  };

  // Typing can shrink the list and clamp scrollY upward; that jump is
  // not the user scrolling away. Re-anchor after the clamp settles.
  useEffect(() => {
    if (!searchOpen) return;
    queryChangedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      scrollAnchorRef.current = window.scrollY;
    }, QUERY_SCROLL_GUARD_MS);
    return () => window.clearTimeout(timer);
  }, [searchQuery, searchOpen]);

  // Scrolling the list collapses the pill back into the orb. Guards:
  // ignore the focus scroll-into-view right after opening, and the
  // scroll clamp right after a query change. Typing itself does not
  // scroll the page, so a deliberate scroll past the delta is the
  // "finished searching" signal.
  useEffect(() => {
    if (!searchOpen) return;
    let raf = 0;
    const step = () => {
      raf = 0;
      const now = Date.now();
      if (now - openedAtRef.current < OPEN_SCROLL_GUARD_MS) return;
      if (now - queryChangedAtRef.current < QUERY_SCROLL_GUARD_MS) return;
      if (Math.abs(window.scrollY - scrollAnchorRef.current) > SCROLL_COLLAPSE_DELTA) {
        setSearchOpen(false);
        searchInputRef.current?.blur();
      }
    };
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(step);
    };
    window.addEventListener("scroll", schedule, { passive: true });
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule);
    };
  }, [searchOpen]);

  const searchField = (id: string, mobile: boolean) => (
    <>
      <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
      <input
        ref={mobile ? searchInputRef : undefined}
        id={id}
        type="search"
        aria-label="חיפוש בכספת"
        value={searchQuery}
        tabIndex={mobile && !searchOpen ? -1 : undefined}
        onChange={(e) => onSearchChange(e.target.value)}
        onKeyDown={
          mobile
            ? (e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  closeSearch(true);
                }
              }
            : undefined
        }
        onBlur={
          mobile
            ? (e) => {
                // Blur to the clear/close button inside the pill keeps
                // it open; blur anywhere else means the user moved on.
                if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node | null)) {
                  setSearchOpen(false);
                }
              }
            : undefined
        }
        placeholder="חיפוש חנות, ביטוח, קוד, סניף..."
        className="control-pill h-11 w-full rounded-full pr-10 pl-11 text-base text-ink placeholder:text-ink-muted transition-control sm:text-sm"
      />
      {searchQuery && (
        <button
          type="button"
          aria-label="נקה חיפוש"
          tabIndex={mobile && !searchOpen ? -1 : undefined}
          // Keep focus in the input: on iOS a tap on a button does
          // not focus it, so without preventDefault the input blurs
          // with relatedTarget=null, which reads as "tap outside"
          // and collapses the pill (and drops the keyboard).
          // Clearing must leave the pill open and focused; only an
          // outside tap or scrolling closes it. No X when empty.
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onSearchChange("");
            if (mobile) searchInputRef.current?.focus({ preventScroll: true });
          }}
          className="absolute left-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-ink-secondary hover:text-ink"
        >
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink-muted/20">
            <X className="h-3.5 w-3.5" />
          </span>
        </button>
      )}
    </>
  );

  return (
    <header
      data-scroll-chrome={compact ? "compact" : "expanded"}
      data-instant={instant}
      data-search-open={searchOpen}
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
      className="vault-header header-safe-inline sticky top-0 z-[45]"
    >
      <div
        className={`chrome-capsule relative mx-auto flex max-w-4xl flex-col rounded-sheet px-4 lg:flex-row lg:items-center lg:justify-between lg:gap-4 lg:rounded-full ${
          compact ? "py-1.5 lg:py-1.5" : "py-2.5 lg:py-3"
        }`}
      >
        {/* Top Row: Brand/Title + orb cluster. On mobile the search
            pill morphs over this row; the row fades out beneath it. */}
        <div className="relative flex min-w-0 flex-1 items-center">
          <div
            aria-hidden={searchOpen || undefined}
            className={`search-row-fade flex w-full items-center justify-between gap-3 ${
              searchOpen
                ? "pointer-events-none invisible -translate-x-2 opacity-0 lg:visible lg:translate-x-0 lg:opacity-100"
                : "visible translate-x-0 opacity-100"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <Image
                src="/icons/icon-192.png"
                alt="הכספת המשפחתית"
                width={34}
                height={34}
                className={`shrink-0 rounded-control shadow-card ring-1 ring-white/50 transition-[width,height] duration-slow ease-house lg:hidden ${
                  compact ? "h-6 w-6" : "h-7 w-7"
                }`}
              />
              <div className="min-w-0">
                <h1
                  key={searchQuery ? "search" : activeTab}
                  className={`truncate type-title leading-tight tracking-tight text-ink transition-[font-size] duration-slow ease-house lg:text-2xl ${
                    compact ? "text-sm" : "text-base"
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

            {/* Mobile Floating Glass Orbs (Search + Reminders Bell +
                Liquid Glass Menu Dropdown) */}
            <div className="flex shrink-0 items-center gap-2 lg:hidden">
              <button
                ref={searchButtonRef}
                id="mobile-search-button"
                type="button"
                onClick={openSearch}
                aria-label={
                  searchQuery ? "חיפוש, פילטר פעיל" : "חיפוש בכספת"
                }
                aria-expanded={searchOpen}
                aria-controls="global-search-input"
                tabIndex={searchOpen ? -1 : undefined}
                className="control-orb relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:text-brand-text"
              >
                <Search className="h-4.5 w-4.5" />
                {searchQuery && !searchOpen && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -left-0.5 h-3 w-3 rounded-full bg-gold-solid shadow-card ring-2 ring-white/70"
                  />
                )}
              </button>

              <button
                id="mobile-expiry-reminders-button"
                type="button"
                onClick={onOpenExpiry}
                aria-label="תזכורות תפוגה"
                tabIndex={searchOpen ? -1 : undefined}
                className="control-orb relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:text-brand-text"
              >
                <Bell className="h-4.5 w-4.5" />
                {expiryAlertCount > 0 && (
                  <span className="absolute -top-0.5 -left-0.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-gold-solid px-1 text-caption font-bold text-white shadow-card tabular-nums">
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

          {/* Mobile search pill: morphs out of the search orb. Always
              rendered so focus() in the tap handler can open the
              keyboard; collapsed it is orb-sized and transparent. */}
          <div
            aria-hidden={!searchOpen || undefined}
            className={`search-morph absolute top-1/2 h-11 -translate-y-1/2 overflow-hidden rounded-full lg:hidden ${
              searchOpen ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
            style={{
              width: searchOpen ? "100%" : "44px",
              insetInlineEnd: searchOpen ? "0px" : `${SEARCH_ORB_OFFSET}px`,
            }}
          >
            <div className="relative h-11 w-full">
              {searchField("global-search-input", true)}
            </div>
          </div>
        </div>

        {/* Desktop: the pill stays visible, no morph needed. */}
        <div className="relative hidden w-full lg:block lg:max-w-sm">
          {searchField("global-search-input-desktop", false)}
        </div>
      </div>
    </header>
  );
}
