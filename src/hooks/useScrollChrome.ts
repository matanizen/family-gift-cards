"use client";

import { useEffect, useRef, useState } from "react";
import {
  INITIAL_SCROLL_CHROME,
  nextScrollChrome,
  type ScrollChromeState,
} from "@/lib/scroll-chrome";

/**
 * Tab switches expand the chrome synchronously, before the tab
 * indicator starts gliding. The previous approach inferred the switch
 * from the scroll jump afterwards, which failed twice over: from a
 * shallow scroll (<320px, where compacting already happens) the jump
 * was too small to detect, so the 280ms layout expansion (dock width,
 * padding, labels, header) animated underneath the gliding pill; and
 * from a deep scroll the layout snapped mid-glide, changing the
 * pill's pixel width/position under its percentage transform. Both
 * read as a stuck dock animation on device. Expanding in the same
 * React batch as the tab change means the pill glides over a static,
 * final layout — the only motion on screen.
 */
const TAB_SWITCH_EVENT = "vault:tab-switch";

/** Call synchronously in the tab-switch handler, before setActiveTab. */
export function notifyScrollChromeTabSwitch() {
  window.dispatchEvent(new Event(TAB_SWITCH_EVENT));
}

/**
 * Feeds window scrolling into the pure state machine in
 * `src/lib/scroll-chrome.ts` (issue #70).
 *
 * - Passive listener + rAF throttle: at most one state-machine step per
 *   frame, and React state only changes when compact actually toggles,
 *   so scrolling never re-renders the chrome per pixel.
 * - prefers-reduced-motion disables shrinking entirely (and reacts live
 *   if the preference changes).
 * - `forceExpanded` (focus inside the chrome) restores and holds the
 *   expanded state; see the state machine for the anchor semantics.
 */
export function useScrollChrome(forceExpanded = false): {
  compact: boolean;
  /** True briefly after a tab switch: chrome layout is already at its
   *  expanded size with layout transitions suppressed, so nothing
   *  moves under the gliding tab indicator. Labels still fade in. */
  instant: boolean;
} {
  const [compact, setCompact] = useState(false);
  const [instant, setInstant] = useState(false);
  const instantTimerRef = useRef(0);
  const machineRef = useRef<ScrollChromeState>(INITIAL_SCROLL_CHROME);
  const reducedMotionRef = useRef(false);
  const forceExpandedRef = useRef(forceExpanded);

  useEffect(() => {
    forceExpandedRef.current = forceExpanded;
    // Apply the force immediately instead of waiting for the next scroll
    // event: focusing search while compact must restore right away.
    const next = nextScrollChrome(machineRef.current, window.scrollY, {
      reducedMotion: reducedMotionRef.current,
      forceExpanded,
    });
    machineRef.current = next;
    setCompact(next.compact);
  }, [forceExpanded]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = media.matches;

    let raf = 0;
    const step = () => {
      raf = 0;
      const next = nextScrollChrome(machineRef.current, window.scrollY, {
        reducedMotion: reducedMotionRef.current,
        forceExpanded: forceExpandedRef.current,
      });
      machineRef.current = next;
      setCompact((prev) => (prev === next.compact ? prev : next.compact));
    };
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(step);
    };
    const onMediaChange = () => {
      reducedMotionRef.current = media.matches;
      schedule();
    };
    const onTabSwitch = () => {
      // Expand now, in the caller's batch, with layout transitions
      // suppressed (data-instant). The scroll-to-top that follows then
      // finds the machine already expanded at the top, so no second
      // layout change lands mid-glide. Instant outlasts the 200ms
      // label fade so re-enabling transitions cannot restart it.
      machineRef.current = INITIAL_SCROLL_CHROME;
      setCompact(false);
      setInstant(true);
      window.clearTimeout(instantTimerRef.current);
      instantTimerRef.current = window.setTimeout(() => setInstant(false), 260);
    };

    step();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener(TAB_SWITCH_EVENT, onTabSwitch);
    media.addEventListener("change", onMediaChange);
    return () => {
      window.clearTimeout(instantTimerRef.current);
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener(TAB_SWITCH_EVENT, onTabSwitch);
      media.removeEventListener("change", onMediaChange);
    };
  }, []);

  return { compact, instant };
}
