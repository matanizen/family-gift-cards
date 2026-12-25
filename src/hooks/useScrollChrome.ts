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
} {
  const [compact, setCompact] = useState(false);
  const [scrolled, setScrolled] = useState(false);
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
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule);
      media.removeEventListener("change", onMediaChange);
    };
  }, []);

  return { compact, scrolled };
}
