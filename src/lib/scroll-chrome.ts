/**
 * Scroll-driven chrome state (issue #70): the header capsule and bottom
 * dock shrink while scrolling down and restore on scroll up, iOS 26 style.
 *
 * Pure state machine so the hysteresis is unit-testable without a browser.
 * The hook in `src/hooks/useScrollChrome.ts` feeds it window scrollY.
 *
 * Hysteresis, not a raw threshold: compacting needs a sustained downward
 * run past `compactAfter`, restoring needs a deliberate upward run. The
 * anchor tracks the trough while expanded and the peak while compact, so
 * slow scrolls accumulate and jitter / rubber-banding never flaps the
 * chrome. Near the top the chrome is always expanded.
 */
export interface ScrollChromeState {
  compact: boolean;
  /** Trough (expanded) or peak (compact) scrollY the delta is measured from. */
  anchorY: number;
}

export const SCROLL_CHROME = {
  /** At or above this scrollY the chrome is always expanded. */
  topZone: 24,
  /** Never compact before this scrollY, however fast the flick. */
  compactAfter: 96,
  /** Downward run (px from the trough) that compacts. */
  downDelta: 48,
  /** Upward run (px from the peak) that restores. Smaller: restoring
   *  should feel eager, compacting should feel deliberate. */
  upDelta: 32,
} as const;

export const INITIAL_SCROLL_CHROME: ScrollChromeState = {
  compact: false,
  anchorY: 0,
};

export interface ScrollChromeOptions {
  /** prefers-reduced-motion: chrome never shrinks (stable layout). */
  reducedMotion?: boolean;
  /** Focus is inside the chrome (search typing, menu, keyboard nav):
   *  never shrink under the user's hands. */
  forceExpanded?: boolean;
}

export function nextScrollChrome(
  state: ScrollChromeState,
  scrollY: number,
  options: ScrollChromeOptions = {},
): ScrollChromeState {
  // iOS rubber-banding reports negative scrollY at the top.
  const y = Math.max(0, scrollY);

  if (options.reducedMotion || options.forceExpanded || y <= SCROLL_CHROME.topZone) {
    // Anchor follows the current position so that when the force lifts
    // (blur / motion preference change) a fresh downward run is required
    // instead of compacting instantly from a stale trough.
    return state.compact || state.anchorY !== y
      ? { compact: false, anchorY: y }
      : state;
  }

  if (!state.compact) {
    if (y > SCROLL_CHROME.compactAfter && y - state.anchorY >= SCROLL_CHROME.downDelta) {
      return { compact: true, anchorY: y };
    }
    // Track the trough so an up-then-down wiggle measures from its lowest
    // point, and a slow steady scroll still accumulates to downDelta.
    return y < state.anchorY ? { compact: false, anchorY: y } : state;
  }

  if (state.anchorY - y >= SCROLL_CHROME.upDelta) {
    return { compact: false, anchorY: y };
  }
  // Track the peak so restoring measures from the furthest point reached.
  return y > state.anchorY ? { compact: true, anchorY: y } : state;
}

/** Whether content has scrolled under the chrome (drives the edge fades). */
export function isScrolledUnderChrome(scrollY: number): boolean {
  return scrollY > SCROLL_CHROME.topZone;
}
