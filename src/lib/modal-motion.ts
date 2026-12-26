/**
 * Shared motion + close-guard logic for modal sheets/dialogs and toasts.
 *
 * Pure and framework-free so the interruptible-exit state machine can be
 * unit-tested without rendering React. The CSS counterparts of these
 * durations/easing live in `src/app/globals.css` (`.modal-backdrop`,
 * `.sheet-popup`, `.dialog-popup`, `.animate-toast-out`); keep them in sync.
 */

/** House easing curve (also used by tab/popover transitions). */
export const MODAL_EASE = "cubic-bezier(0.22,1,0.36,1)";

/** Sheet/dialog exit duration. Entry uses the same budget. */
export const MODAL_EXIT_MS = 280;

/** Backdrop fade duration (slightly shorter so the sheet leads). */
export const MODAL_BACKDROP_MS = 260;

/**
 * Toast exit duration. Must match the `.animate-toast-out` animation in
 * globals.css (180ms): useExitPresence unmounts after this long, so a
 * larger value only holds an invisible toast mounted (this was 220
 * against a 180ms CSS exit). Guarded by modal-motion.test.
 */
export const TOAST_EXIT_MS = 180;

/**
 * Safety net: if a CSS transition never reports completion (element hidden,
 * reduced-motion quirks, interrupted compositing), the parent is still
 * notified after this long so no backdrop/scroll-lock can get stuck.
 * Must stay above MODAL_EXIT_MS.
 */
export const MODAL_EXIT_FALLBACK_MS = 450;

export type ModalCloseReason =
  | "escape-key"
  | "outside-press"
  | "swipe"
  | "close-press"
  | "imperative-action"
  | (string & {});

export interface ModalCloseGuard {
  reason: ModalCloseReason;
  /** Master lock, e.g. while saving/migrating. Blocks every close path. */
  canClose: boolean;
  closeOnBackdrop: boolean;
  closeOnEscape: boolean;
  /**
   * True when the modal consumed Escape itself (e.g. CashierCodeModal
   * exiting its landscape overlay first). Escape then must not close.
   */
  escapeIntercepted?: boolean;
}

/**
 * Single decision point for whether a user-initiated close may proceed.
 * Programmatic closes from the parent (unmount / open=false) never pass
 * through here and always win immediately.
 */
export function shouldAllowModalClose({
  reason,
  canClose,
  closeOnBackdrop,
  closeOnEscape,
  escapeIntercepted = false,
}: ModalCloseGuard): boolean {
  if (!canClose) return false;
  switch (reason) {
    case "escape-key":
      return closeOnEscape && !escapeIntercepted;
    case "outside-press":
      return closeOnBackdrop;
    default:
      // swipe (velocity/distance already judged by Base UI), close-press,
      // imperative-action, and any future Base UI reason.
      return true;
  }
}

/**
 * Presence state machine for interruptible exits.
 *
 * Parents mount modals conditionally (`{open && <Modal onClose={...} />}`),
 * so a user-initiated close cannot unmount immediately or the exit
 * animation would never paint. Instead the shell enters `closing`, Base UI
 * animates out, and only on `exit-complete` is the parent notified
 * (`shouldNotifyParent`) so it can unmount. Reopening mid-exit reverses
 * cleanly and cancels the pending notification. An external close
 * (controlled `open` flipping to false) animates the same way but must not
 * echo `onClose` back to the parent that already closed it.
 */
export type ModalPresencePhase = "open" | "closing" | "closed";

export interface ModalPresenceState {
  phase: ModalPresencePhase;
  /** Who initiated the current close; null while open/closed. */
  origin: "internal" | "external" | null;
}

export type ModalPresenceEvent =
  | "request-close"
  | "external-close"
  | "reopen"
  | "exit-complete";

export const INITIAL_MODAL_PRESENCE: ModalPresenceState = {
  phase: "open",
  origin: null,
};

export function transitionModalPresence(
  state: ModalPresenceState,
  event: ModalPresenceEvent
): { state: ModalPresenceState; shouldNotifyParent: boolean } {
  switch (event) {
    case "request-close":
      if (state.phase !== "open") {
        return { state, shouldNotifyParent: false };
      }
      return {
        state: { phase: "closing", origin: "internal" },
        shouldNotifyParent: false,
      };
    case "external-close":
      if (state.phase === "open") {
        return {
          state: { phase: "closing", origin: "external" },
          shouldNotifyParent: false,
        };
      }
      if (state.phase === "closing" && state.origin === "internal") {
        // Parent closed on its own mid-exit: it no longer needs notifying.
        return {
          state: { phase: "closing", origin: "external" },
          shouldNotifyParent: false,
        };
      }
      return { state, shouldNotifyParent: false };
    case "reopen":
      if (state.phase === "open") {
        return { state, shouldNotifyParent: false };
      }
      // Interruptible exit: reverse before completion, drop pending notify.
      return { state: INITIAL_MODAL_PRESENCE, shouldNotifyParent: false };
    case "exit-complete":
      if (state.phase !== "closing") {
        return { state, shouldNotifyParent: false };
      }
      return {
        state: { phase: "closed", origin: null },
        shouldNotifyParent: state.origin === "internal",
      };
  }
}
