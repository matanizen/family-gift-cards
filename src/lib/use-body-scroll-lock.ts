"use client";

import { useEffect } from "react";

/**
 * Reference-counted scroll lock for stacked or transitioning modals.
 *
 * Prevents nested dialogs (e.g., ItemDetailSheet -> CashierCodeModal or
 * ExpiryRemindersModal -> ItemDetailSheet) from clobbering
 * `document.body.style.overflow` or leaving the page permanently unscrollable.
 */
let activeLocks = 0;
let savedOverflow = "";

export function useBodyScrollLock(locked: boolean) {
  useEffect(() => {
    if (!locked) return;

    if (activeLocks === 0) {
      savedOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    activeLocks += 1;

    return () => {
      activeLocks = Math.max(0, activeLocks - 1);
      if (activeLocks === 0) {
        document.body.style.overflow = savedOverflow;
      }
    };
  }, [locked]);
}
