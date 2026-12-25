/**
 * Gesture math (issue #76) — pure functions, unit-tested in
 * src/lib/__tests__/ui-motion-haptics.test.ts. DOM/pointer glue lives
 * in the components.
 *
 * Card swipe is physical, not logical: in this RTL app swiping left
 * is the "forward" direction (content moves toward the end edge), so
 * left = primary action (cashier barcode), right = secondary (copy).
 * The mapping is deliberately the same in LTR terms of finger motion,
 * which is what the hand expects.
 */

export const CARD_SWIPE_THRESHOLD_PX = 72;
export const PULL_REFRESH_THRESHOLD_PX = 80;

export type CardSwipeAction = "cashier" | "copy" | null;

export function cardSwipeAction(dx: number): CardSwipeAction {
  if (dx <= -CARD_SWIPE_THRESHOLD_PX) return "cashier";
  if (dx >= CARD_SWIPE_THRESHOLD_PX) return "copy";
  return null;
}

/** Rubber-band resistance past the threshold so the card never flies. */
export function swipeOffset(dx: number): number {
  const limit = CARD_SWIPE_THRESHOLD_PX * 1.6;
  if (Math.abs(dx) <= limit) return dx;
  return Math.sign(dx) * (limit + (Math.abs(dx) - limit) * 0.25);
}

/** 0..1 pull progress; refresh triggers at 1. */
export function pullProgress(dy: number): number {
  return Math.max(0, Math.min(1, dy / PULL_REFRESH_THRESHOLD_PX));
}

/** Pinch: scale from finger-distance ratio, clamped to [1, max]. */
export function pinchScale(
  startScale: number,
  startDistance: number,
  currentDistance: number,
  maxScale: number,
): number {
  if (startDistance <= 0) return startScale;
  const next = startScale * (currentDistance / startDistance);
  return Math.max(1, Math.min(maxScale, next));
}

export function pointerDistance(
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
