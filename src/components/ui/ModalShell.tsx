"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Drawer } from "@base-ui/react/drawer";
import { Dialog } from "@base-ui/react/dialog";
import { DirectionProvider } from "@base-ui/react/direction-provider";
import {
  INITIAL_MODAL_PRESENCE,
  MODAL_EXIT_FALLBACK_MS,
  shouldAllowModalClose,
  transitionModalPresence,
  type ModalPresenceEvent,
  type ModalPresenceState,
} from "@/lib/modal-motion";

/**
 * Headless modal shells built on Base UI Drawer/Dialog.
 *
 * Parents mount modals conditionally and pass `onClose`; the shells keep the
 * popup mounted through its exit animation and only then notify the parent
 * (see `transitionModalPresence`). Base UI provides the focus trap, initial
 * focus, focus return to the previously focused element, scroll lock,
 * nested-modal stacking, and — for Drawer — velocity-aware swipe-to-dismiss
 * with snap points and rubber-band damping. Motion styling lives in
 * globals.css (`.modal-backdrop`, `.sheet-popup`, `.dialog-popup`).
 */

export interface ModalShellApi {
  /**
   * Begin the animated close (guarded by `canClose`). The parent's
   * `onClose` fires after the exit completes. Use this for every
   * user-facing dismiss control instead of calling `onClose` directly,
   * which would unmount in one frame.
   */
  requestClose: () => void;
}

export interface ModalShellProps {
  /** Controlled open state; defaults to true for mount-to-open parents. */
  open?: boolean;
  onClose: () => void;
  /** Master lock (e.g. while saving). Blocks swipe/backdrop/Escape/close. */
  canClose?: boolean;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  /**
   * Consume Escape before it closes (return true), e.g. to exit a nested
   * overlay state first. Only called for Escape-initiated closes.
   */
  onEscapeIntercept?: () => boolean;
  /**
   * Receives an unguarded animated close so logic outside the render prop
   * (e.g. a submit handler finishing while `canClose` is still false) can
   * close with the exit animation instead of unmounting in one frame.
   */
  forceCloseRef?: RefObject<(() => void) | null>;
  zIndexClass?: string;
  /** Applied to the popup element (role="dialog"). */
  dialogId?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  backdropClassName?: string;
  viewportClassName?: string;
  popupClassName?: string;
  children: (api: ModalShellApi) => ReactNode;
}

interface PresenceGuards {
  canClose: boolean;
  closeOnBackdrop: boolean;
  closeOnEscape: boolean;
}

/**
 * Mount order of live modal shells, for the Escape fallback below.
 * Base UI ignores an Escape pressed in the first ~100ms after mount
 * (before its key handler/focus guard settles — slower first paint
 * from the glass chrome made this reachable, e2e vault Phase 3E), so
 * the topmost shell handles Escape itself in the capture phase and
 * stops it reaching Base UI's handler a second time. Nested shells
 * below the top never see it, preserving Escape layering.
 */
const modalStack: symbol[] = [];

function useModalPresence(
  openProp: boolean,
  onClose: () => void,
  guards: PresenceGuards,
  onEscapeIntercept?: () => boolean,
  forceCloseRef?: RefObject<(() => void) | null>
) {
  const [presence, setPresence] =
    useState<ModalPresenceState>(INITIAL_MODAL_PRESENCE);
  const presenceRef = useRef(presence);
  const onCloseRef = useRef(onClose);
  const guardsRef = useRef(guards);
  const interceptRef = useRef(onEscapeIntercept);

  useEffect(() => {
    onCloseRef.current = onClose;
    guardsRef.current = guards;
    interceptRef.current = onEscapeIntercept;
  });

  const apply = useCallback((event: ModalPresenceEvent) => {
    const result = transitionModalPresence(presenceRef.current, event);
    presenceRef.current = result.state;
    setPresence(result.state);
    if (result.shouldNotifyParent) {
      onCloseRef.current();
    }
  }, []);

  const requestClose = useCallback(() => {
    if (!guardsRef.current.canClose) return;
    apply("request-close");
  }, [apply]);

  const forceClose = useCallback(() => apply("request-close"), [apply]);

  useEffect(() => {
    if (!forceCloseRef) return;
    forceCloseRef.current = forceClose;
    return () => {
      if (forceCloseRef.current === forceClose) {
        forceCloseRef.current = null;
      }
    };
  }, [forceClose, forceCloseRef]);

  // Controlled `open` sync: external close animates out without echoing
  // onClose; flipping back to true mid-exit interrupts and reopens.
  const firstSyncRef = useRef(true);
  useEffect(() => {
    if (firstSyncRef.current) {
      firstSyncRef.current = false;
      if (openProp) return;
    }
    apply(openProp ? "reopen" : "external-close");
  }, [openProp, apply]);

  // Fallback: never leave a closing modal mounted (stuck backdrop/scroll
  // lock) if the CSS transition completion is somehow missed. Unmounting
  // mid-exit clears this, so onClose is never called twice.
  useEffect(() => {
    if (presence.phase !== "closing") return;
    const timer = window.setTimeout(
      () => apply("exit-complete"),
      MODAL_EXIT_FALLBACK_MS
    );
    return () => window.clearTimeout(timer);
  }, [presence.phase, apply]);

  const handleOpenChange = useCallback(
    (
      nextOpen: boolean,
      details: { reason: string; cancel: () => void }
    ) => {
      if (nextOpen) {
        apply("reopen");
        return;
      }
      const escapeIntercepted =
        details.reason === "escape-key" &&
        (interceptRef.current?.() ?? false);
      const allowed = shouldAllowModalClose({
        reason: details.reason,
        escapeIntercepted,
        ...guardsRef.current,
      });
      if (!allowed) {
        // Drawer snaps back / dialog stays open; nothing unmounts.
        details.cancel();
        return;
      }
      apply("request-close");
    },
    [apply]
  );

  const handleOpenChangeComplete = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) apply("exit-complete");
    },
    [apply]
  );

  // Escape fallback (see modalStack): capture phase, topmost shell only.
  // Mirrors handleOpenChange's guard/intercept logic exactly, then stops
  // the event so Base UI does not process the same Escape again.
  useEffect(() => {
    const id = Symbol("modal-shell");
    modalStack.push(id);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (modalStack[modalStack.length - 1] !== id) return;
      event.preventDefault();
      event.stopPropagation();
      if (presenceRef.current.phase !== "open") return;
      const escapeIntercepted = interceptRef.current?.() ?? false;
      const allowed = shouldAllowModalClose({
        reason: "escape-key",
        escapeIntercepted,
        ...guardsRef.current,
      });
      if (allowed) apply("request-close");
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      const index = modalStack.indexOf(id);
      if (index >= 0) modalStack.splice(index, 1);
    };
  }, [apply]);

  return {
    isOpen: presence.phase === "open",
    requestClose,
    handleOpenChange,
    handleOpenChangeComplete,
  };
}

/** True at the `sm` breakpoint and up, where sheets become centered. */
function useIsDesktopSheet() {
  const [isDesktop, setIsDesktop] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 640px)").matches
  );
  useEffect(() => {
    const query = window.matchMedia("(min-width: 640px)");
    const onChange = () => setIsDesktop(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return isDesktop;
}

export interface SheetShellProps extends ModalShellProps {
  /**
   * Snap detents as viewport-height fractions, e.g. `[0.55, 1]`. The sheet
   * opens at the last (full) detent; dragging down snaps to the peek detent
   * before a further velocity/distance swipe dismisses. Mobile only —
   * centered desktop sheets ignore detents. Omit for a single-detent sheet
   * that snaps back or dismisses.
   */
  snapPoints?: number[];
}

/**
 * Bottom sheet on mobile, centered dialog on `sm`+ (positioning is the
 * caller's viewport/popup classes). Swipe-down dismiss with velocity,
 * rubber-band damping past the top, virtual-keyboard awareness, RTL.
 */
export function SheetShell({
  open = true,
  onClose,
  canClose = true,
  closeOnBackdrop = true,
  closeOnEscape = true,
  onEscapeIntercept,
  forceCloseRef,
  zIndexClass = "z-50",
  dialogId,
  ariaLabel,
  ariaLabelledBy,
  backdropClassName = "",
  viewportClassName = "",
  popupClassName = "",
  snapPoints,
  children,
}: SheetShellProps) {
  const presence = useModalPresence(
    open,
    onClose,
    { canClose, closeOnBackdrop, closeOnEscape },
    onEscapeIntercept,
    forceCloseRef
  );
  const popupRef = useRef<HTMLDivElement | null>(null);
  const isDesktop = useIsDesktopSheet();
  const activeSnapPoints =
    snapPoints && snapPoints.length > 1 && !isDesktop
      ? snapPoints
      : undefined;

  return (
    <DirectionProvider direction="rtl">
      <Drawer.Root
        open={presence.isOpen}
        onOpenChange={presence.handleOpenChange}
        onOpenChangeComplete={presence.handleOpenChangeComplete}
        disablePointerDismissal={!closeOnBackdrop || !canClose}
        swipeDirection="down"
        snapPoints={activeSnapPoints}
        defaultSnapPoint={
          activeSnapPoints
            ? activeSnapPoints[activeSnapPoints.length - 1]
            : undefined
        }
      >
        <Drawer.VirtualKeyboardProvider>
          <Drawer.Portal>
            <Drawer.Backdrop
              className={`modal-backdrop fixed inset-0 ${zIndexClass} ${backdropClassName}`.trim()}
            />
            <Drawer.Viewport
              className={`fixed inset-0 ${zIndexClass} flex items-end justify-center overflow-hidden sm:items-center sm:p-4 ${viewportClassName}`.trim()}
            >
              <Drawer.Popup
                ref={popupRef}
                id={dialogId}
                aria-label={ariaLabel}
                aria-labelledby={ariaLabelledBy}
                initialFocus={popupRef}
                className={`sheet-popup outline-none ${popupClassName}`.trim()}
              >
                {children({ requestClose: presence.requestClose })}
              </Drawer.Popup>
            </Drawer.Viewport>
          </Drawer.Portal>
        </Drawer.VirtualKeyboardProvider>
      </Drawer.Root>
    </DirectionProvider>
  );
}

/**
 * Centered/fullscreen dialog without swipe (checkout code, attachment
 * lightbox): focus trap + return, scroll lock, backdrop fade, opacity-only
 * exit so no transform ever sits over the code or contains fixed overlays.
 */
export function DialogShell({
  open = true,
  onClose,
  canClose = true,
  closeOnBackdrop = true,
  closeOnEscape = true,
  onEscapeIntercept,
  forceCloseRef,
  zIndexClass = "z-50",
  dialogId,
  ariaLabel,
  ariaLabelledBy,
  backdropClassName = "",
  viewportClassName = "",
  popupClassName = "",
  children,
}: ModalShellProps) {
  const presence = useModalPresence(
    open,
    onClose,
    { canClose, closeOnBackdrop, closeOnEscape },
    onEscapeIntercept,
    forceCloseRef
  );
  const popupRef = useRef<HTMLDivElement | null>(null);

  return (
    <DirectionProvider direction="rtl">
      <Dialog.Root
        open={presence.isOpen}
        onOpenChange={presence.handleOpenChange}
        onOpenChangeComplete={presence.handleOpenChangeComplete}
        disablePointerDismissal={!closeOnBackdrop || !canClose}
      >
        <Dialog.Portal>
          <Dialog.Backdrop
            className={`modal-backdrop fixed inset-0 ${zIndexClass} ${backdropClassName}`.trim()}
          />
          <Dialog.Viewport
            className={`fixed inset-0 ${zIndexClass} flex overflow-hidden ${viewportClassName}`.trim()}
          >
            <Dialog.Popup
              ref={popupRef}
              id={dialogId}
              aria-label={ariaLabel}
              aria-labelledby={ariaLabelledBy}
              initialFocus={popupRef}
              className={`dialog-popup outline-none ${popupClassName}`.trim()}
            >
              {children({ requestClose: presence.requestClose })}
            </Dialog.Popup>
          </Dialog.Viewport>
        </Dialog.Portal>
      </Dialog.Root>
    </DirectionProvider>
  );
}

export { Drawer, Dialog };
