"use client";

import { useEffect, useRef, useState } from "react";
import { pullProgress, PULL_REFRESH_THRESHOLD_PX } from "@/lib/gestures";
import { hapticTick } from "@/lib/haptics";

/**
 * Pull-to-refresh (issue #76): touch drag down from the very top of
 * the page past 80px triggers the same manual refresh as the header
 * menu. Axis-locked (horizontal card swipes never engage it), inert
 * while a modal is open or the page is scrolled, one haptic tick on
 * trigger. Returns the current pull distance for the indicator.
 */
export function usePullToRefresh(onRefresh: () => void, enabled: boolean) {
  const [pullY, setPullY] = useState(0);
  const stateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    locked: "x" | "y" | null;
  } | null>(null);
  const refreshRef = useRef(onRefresh);
  useEffect(() => {
    refreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    if (!enabled) return;

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== "touch") return;
      if (window.scrollY > 0) return;
      if (document.querySelector('[role="dialog"]')) return;
      stateRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        locked: null,
      };
    };
    const onPointerMove = (e: PointerEvent) => {
      const state = stateRef.current;
      if (!state || state.pointerId !== e.pointerId) return;
      const dx = e.clientX - state.startX;
      const dy = e.clientY - state.startY;
      if (!state.locked && Math.hypot(dx, dy) > 10) {
        state.locked =
          Math.abs(dy) > Math.abs(dx) && dy > 0 ? "y" : "x";
      }
      if (state.locked !== "y") return;
      // Resistance: indicator travels half the finger distance.
      setPullY(Math.min(dy * 0.5, PULL_REFRESH_THRESHOLD_PX * 0.75));
    };
    const finish = (e: PointerEvent) => {
      const state = stateRef.current;
      stateRef.current = null;
      setPullY(0);
      if (!state || state.pointerId !== e.pointerId) return;
      if (state.locked !== "y") return;
      if (pullProgress(e.clientY - state.startY) >= 1) {
        hapticTick();
        refreshRef.current();
      }
    };

    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [enabled]);

  return { pullY, progress: pullProgress(pullY * 2) };
}
