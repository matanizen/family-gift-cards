"use client";

import { useEffect, useState } from "react";
import { TOAST_EXIT_MS } from "@/lib/modal-motion";

/**
 * Keeps the last non-null value mounted through an exit animation.
 *
 * When `value` becomes null, the previous value stays rendered with
 * `exiting=true` for `exitMs` (style it via `[data-exiting]`), then
 * unmounts. A new value arriving mid-exit interrupts cleanly: the pending
 * unmount is cancelled and the new value renders in the entering state.
 */
export function useExitPresence<T>(
  value: T | null,
  exitMs: number = TOAST_EXIT_MS
): { rendered: T | null; exiting: boolean } {
  const [state, setState] = useState<{
    rendered: T | null;
    exiting: boolean;
    prevValue: T | null;
  }>({ rendered: value, exiting: false, prevValue: value });

  // Adjust state during render when the value changes (React's recommended
  // alternative to setState-in-effect for prop-derived state).
  if (value !== state.prevValue) {
    if (value !== null) {
      setState({ rendered: value, exiting: false, prevValue: value });
    } else {
      setState({
        rendered: state.rendered,
        exiting: state.rendered !== null,
        prevValue: value,
      });
    }
  }

  useEffect(() => {
    if (!state.exiting) return;
    const timer = window.setTimeout(() => {
      setState((prev) =>
        prev.exiting ? { ...prev, rendered: null, exiting: false } : prev
      );
    }, exitMs);
    return () => window.clearTimeout(timer);
  }, [state.exiting, exitMs]);

  return { rendered: state.rendered, exiting: state.exiting };
}
