import type { KeyboardEvent } from "react";
import { nextMenuIndex, nextTabIndex } from "@/lib/aria-keyboard";

/**
 * DOM glue for the ARIA tablist/menu keyboard patterns (issue #74).
 * Attach `onTabListKeyDown` to the `role="tablist"` container and give
 * each tab a roving tabIndex (selected = 0, others = -1); arrows move
 * focus and activate (click) the target tab, skipping disabled tabs.
 * Attach `onMenuKeyDown` to the `role="menu"` container; it moves
 * focus between enabled menuitems. Escape/Tab stay with the caller.
 */

function enabledItems(
  container: HTMLElement,
  selector: string,
): HTMLButtonElement[] {
  return [...container.querySelectorAll<HTMLButtonElement>(selector)].filter(
    (el) => !el.disabled,
  );
}

export function onTabListKeyDown(e: KeyboardEvent<HTMLElement>) {
  const tabs = enabledItems(e.currentTarget, '[role="tab"]');
  const current = tabs.indexOf(document.activeElement as HTMLButtonElement);
  const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
  const next = nextTabIndex(e.key, current, tabs.length, rtl);
  if (next === null) return;
  e.preventDefault();
  tabs[next].focus();
  tabs[next].click();
}

export function onMenuKeyDown(e: KeyboardEvent<HTMLElement>) {
  const items = enabledItems(
    e.currentTarget,
    '[role="menuitem"], [role="menuitemradio"]',
  );
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = nextMenuIndex(e.key, current, items.length);
  if (next === null) return;
  e.preventDefault();
  items[next].focus();
}

/** Focus the first (or last) enabled menuitem inside a menu container. */
export function focusMenuItem(
  container: HTMLElement | null,
  which: "first" | "last",
) {
  if (!container) return;
  const items = enabledItems(
    container,
    '[role="menuitem"], [role="menuitemradio"]',
  );
  const target = which === "first" ? items[0] : items[items.length - 1];
  target?.focus();
}
