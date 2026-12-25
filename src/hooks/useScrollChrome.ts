"use client";

import { useEffect, useRef, useState } from "react";
import {
  INITIAL_SCROLL_CHROME,
  isScrolledUnderChrome,
  nextScrollChrome,
  type ScrollChromeState,
} from "@/lib/scroll-chrome";

/**
 * Feeds window scrolling into the pure state machine in
 * `src/lib/scroll-chrome.ts` (issue #70).
 *
 * - Passive listener + rAF throttle: at most one state-machine step per
 *   frame, and React state only changes when compact/scrolled actually
 *   toggle, so scrolling never re-renders the chrome per pixel.
 * - prefers-reduced-motion disables shrinking entirely (and reacts live
 *   if the preference changes); the scroll-edge fade still shows, as it
 *   is a static gradient, not motion.
 * - `forceExpanded` (focus inside the chrome) restores and holds the
 *   expanded state; see the state machine for the anchor semantics.
 */
export function useScrollChrome(forceExpanded = false): {
  compact: boolean;
  scrolled: boolean;
  /** True for one frame after a programmatic scroll jump (tab switch):
   *  chrome layout snaps instead of animating under the tab indicator. */
  instant: boolean;
} {
  const [compact, setCompact] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [instant, setInstant] = useState(false);
  const lastYRef = useRef(0);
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
      const y = window.scrollY;
      const next = nextScrollChrome(machineRef.current, y, {
        reducedMotion: reducedMotionRef.current,
        forceExpanded: forceExpandedRef.current,
      });
      // A >320px move in one frame is a programmatic jump (tab switch
      // scrolls to top instantly), not a finger scroll: snap the chrome
      // layout this frame so its expansion does not fight the gliding
      // tab indicator. Finger scrolls move far less per frame.
      const jumped = Math.abs(y - lastYRef.current) > 320;
      lastYRef.current = y;
      if (jumped && next.compact !== machineRef.current.compact) {
        setInstant(true);
        window.clearTimeout(instantTimerRef.current);
        instantTimerRef.current = window.setTimeout(() => setInstant(false), 80);
      }
      machineRef.current = next;
      setCompact((prev) => (prev === next.compact ? prev : next.compact));
      const under = isScrolledUnderChrome(y);
      setScrolled((prev) => (prev === under ? prev : under));
    };
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(step);
    };
    const onMediaChange = () => {
      reducedMotionRef.current = media.matches;
      schedule();
    };

    step();
    window.addEventListener("scroll", schedule, { passive: true });
    media.addEventListener("change", onMediaChange);
    return () => {
      window.clearTimeout(instantTimerRef.current);
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule);
      media.removeEventListener("change", onMediaChange);
    };
  }, []);

  return { compact, scrolled, instant };
}
