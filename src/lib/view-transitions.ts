/**
 * View Transitions for the vault list + card→detail shared element
 * (issue #71). Pure decision/naming helpers plus a thin orchestration
 * wrapper around the native `document.startViewTransition`.
 *
 * Why the native API instead of React's `<ViewTransition>`: React only
 * activates its component inside a Transition/Suspense boundary, so every
 * transition-wrapped state change (search typing, realtime refresh, tab
 * switches, delete/undo) would animate, and its shared-element pairing
 * expects the source to unmount while the target mounts — here the card
 * stays mounted behind the detail sheet. The native API lets us animate
 * exactly the discrete list-shape changes (filter / sort / tag) and the
 * card tap, keep urgent updates urgent (callers `flushSync` inside the
 * update callback), and feature-detect per call. 0KB either way.
 *
 * Fallback contract: where `startViewTransition` is missing (Safari < 18,
 * older Firefox) or the user prefers reduced motion, the update runs
 * immediately with no animation — the same end state, no remount flash.
 * `view-transition-class` (stagger grouping) is progressive enhancement:
 * browsers without it still morph/fade by name, just without stagger.
 */

/** First 8 items stagger (indices 0..7); the rest move together. */
export const VT_STAGGER_CAP = 7;

/** Per-step stagger delay. Mirrored by `.vt-stagger-*` in globals.css. */
export const VT_STAGGER_STEP_MS = 24;

export type VaultViewTransitionKind = "list" | "detail";

/**
 * `view-transition-name` must be a valid custom-ident: it cannot start
 * with a digit (UUIDs can) and cannot contain punctuation. Item ids are
 * UUIDs / `demo-*` / local prefixed ids today, but sanitize anyway and
 * append a short hash of the raw id so two ids that sanitize to the same
 * string still get distinct names (duplicate names skip the transition).
 */
function transitionNameSuffix(itemId: string): string {
  const sanitized = itemId.replace(/[^a-zA-Z0-9_-]/g, "-");
  let hash = 5381;
  for (let i = 0; i < itemId.length; i++) {
    hash = ((hash << 5) + hash + itemId.charCodeAt(i)) >>> 0;
  }
  return `${sanitized}-${hash.toString(36)}`;
}

/** Shared-element name for a list card (layout animation on filter/sort). */
export function vaultCardTransitionName(itemId: string): string {
  return `vault-card-${transitionNameSuffix(itemId)}`;
}

/**
 * Shared-element name for the card's identity block (icon + merchant +
 * title) morphing into the detail sheet header. Assigned imperatively to
 * the card only for the duration of the open transition (see
 * VaultWorkspace) so list transitions never snapshot it separately from
 * its card surface.
 */
export function vaultIdentityTransitionName(itemId: string): string {
  return `vault-identity-${transitionNameSuffix(itemId)}`;
}

/**
 * `view-transition-class` list for a card at `index` in the *new* list:
 * the group class (duration/easing in globals.css) plus a capped stagger
 * step. Index beyond the cap shares the last step, so a 50-item list
 * never cascades for seconds.
 */
export function vaultCardTransitionClass(index: number): string {
  const step = Math.min(Math.max(index, 0), VT_STAGGER_CAP);
  return `vault-card-vt vt-stagger-${step}`;
}

export interface ViewTransitionGate {
  /** `document.startViewTransition` exists and is callable. */
  supported: boolean;
  /** `prefers-reduced-motion: reduce` — movement fully off, not slowed. */
  reducedMotion: boolean;
  /** Document is visible; hidden tabs skip straight to the end state. */
  visible: boolean;
}

export function shouldRunViewTransition(gate: ViewTransitionGate): boolean {
  return gate.supported && !gate.reducedMotion && gate.visible;
}

export interface ViewTransitionEnv extends ViewTransitionGate {
  startViewTransition?: (update: () => void) => {
    finished: Promise<void>;
    ready?: Promise<void>;
  };
  /** Tags `<html data-vt-kind>` so CSS can tell list and detail apart. */
  setKind: (kind: VaultViewTransitionKind | null) => void;
}

function browserEnv(): ViewTransitionEnv {
  const supported =
    typeof document !== "undefined" &&
    typeof document.startViewTransition === "function";
  return {
    supported,
    reducedMotion:
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    visible:
      typeof document === "undefined" ||
      document.visibilityState === "visible",
    startViewTransition: supported
      ? (update) => document.startViewTransition(update)
      : undefined,
    setKind: (kind) => {
      if (kind) document.documentElement.dataset.vtKind = kind;
      else delete document.documentElement.dataset.vtKind;
    },
  };
}

/** True when a view transition would actually run right now. */
export function canRunViewTransition(
  env: ViewTransitionEnv = browserEnv()
): boolean {
  return shouldRunViewTransition(env) && !!env.startViewTransition;
}

// Only the latest transition may clear the kind tag: a rapid second
// filter tap skips the first transition, whose settle handler must not
// strip the tag the second transition still needs for its CSS.
let latestTransitionToken = 0;

/**
 * Run `update` inside a view transition of the given kind, or immediately
 * when unsupported / reduced-motion / hidden. The update always runs
 * exactly once. Callers must make the DOM reflect the new state before
 * the update callback returns (React callers wrap state changes in
 * `flushSync`) or the browser snapshots the old layout as the "new" one.
 *
 * Returns whether a transition actually started.
 */
export function runVaultViewTransition(
  kind: VaultViewTransitionKind,
  update: () => void,
  env: ViewTransitionEnv = browserEnv()
): boolean {
  if (!canRunViewTransition(env)) {
    update();
    return false;
  }

  const token = ++latestTransitionToken;
  env.setKind(kind);
  let updateRan = false;
  const runUpdate = () => {
    updateRan = true;
    update();
  };
  let transition: ReturnType<NonNullable<ViewTransitionEnv["startViewTransition"]>>;
  try {
    transition = env.startViewTransition!(runUpdate);
  } catch {
    // Feature-detected but still threw (exotic embedder): fall back to
    // the plain update, never lose it — and never run it twice if the
    // throw somehow came after the callback.
    if (token === latestTransitionToken) env.setKind(null);
    if (!updateRan) update();
    return false;
  }
  const settle = () => {
    if (token === latestTransitionToken) env.setKind(null);
  };
  // `ready` rejects when the transition is skipped (e.g. duplicate
  // names, interrupted by a newer transition); `finished` rejects if
  // the update threw. Neither is an app error — swallow both so rapid
  // filter taps never surface unhandled rejections.
  transition.ready?.catch(() => {});
  transition.finished.then(settle, settle);
  return true;
}
