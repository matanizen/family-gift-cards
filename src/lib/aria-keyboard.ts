/**
 * ARIA keyboard patterns (issue #74) — pure index math, unit-tested in
 * src/lib/__tests__/ui-forms-aria.test.ts. DOM glue lives in
 * src/components/ui/keyboardPatterns.ts.
 *
 * Tablist (APG): Left/Right move between tabs with wrap-around,
 * Home/End jump to first/last, activation is automatic (the focused
 * tab is selected). In RTL the visual order is reversed — the first
 * tab sits at the right — so ArrowLeft moves to the *next* tab and
 * ArrowRight to the previous one, matching what the eye sees.
 *
 * Menu (APG): Up/Down move between items with wrap-around, Home/End
 * jump to first/last. Escape/Tab handling is the caller's (close +
 * refocus trigger), so it is not part of the index math.
 */

export function nextTabIndex(
  key: string,
  current: number,
  count: number,
  rtl: boolean,
): number | null {
  if (count <= 0 || current < 0) return null;
  switch (key) {
    case "Home":
      return 0;
    case "End":
      return count - 1;
    case "ArrowLeft":
      return (current + (rtl ? 1 : -1) + count) % count;
    case "ArrowRight":
      return (current + (rtl ? -1 : 1) + count) % count;
    default:
      return null;
  }
}

export function nextMenuIndex(
  key: string,
  current: number,
  count: number,
): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "Home":
      return 0;
    case "End":
      return count - 1;
    case "ArrowDown":
      return current < 0 ? 0 : (current + 1) % count;
    case "ArrowUp":
      return current < 0 ? count - 1 : (current - 1 + count) % count;
    default:
      return null;
  }
}
