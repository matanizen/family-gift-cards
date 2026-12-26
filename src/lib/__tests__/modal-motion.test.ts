import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  INITIAL_MODAL_PRESENCE,
  MODAL_BACKDROP_MS,
  MODAL_EXIT_FALLBACK_MS,
  MODAL_EXIT_MS,
  shouldAllowModalClose,
  TOAST_EXIT_MS,
  transitionModalPresence,
  type ModalPresenceState,
} from "@/lib/modal-motion";

const guard = {
  canClose: true,
  closeOnBackdrop: true,
  closeOnEscape: true,
};

describe("shouldAllowModalClose", () => {
  it("allows swipe, close button, backdrop and Escape by default", () => {
    for (const reason of [
      "swipe",
      "close-press",
      "outside-press",
      "escape-key",
      "imperative-action",
    ]) {
      assert.equal(shouldAllowModalClose({ ...guard, reason }), true, reason);
    }
  });

  it("canClose=false locks every close path (saving/migrating)", () => {
    for (const reason of ["swipe", "close-press", "outside-press", "escape-key"]) {
      assert.equal(
        shouldAllowModalClose({ ...guard, canClose: false, reason }),
        false,
        reason
      );
    }
  });

  it("respects closeOnBackdrop=false and closeOnEscape=false independently", () => {
    assert.equal(
      shouldAllowModalClose({ ...guard, closeOnBackdrop: false, reason: "outside-press" }),
      false
    );
    assert.equal(
      shouldAllowModalClose({ ...guard, closeOnBackdrop: false, reason: "escape-key" }),
      true
    );
    assert.equal(
      shouldAllowModalClose({ ...guard, closeOnEscape: false, reason: "escape-key" }),
      false
    );
    assert.equal(
      shouldAllowModalClose({ ...guard, closeOnEscape: false, reason: "swipe" }),
      true
    );
  });

  it("an intercepted Escape (landscape overlay) does not close the modal", () => {
    assert.equal(
      shouldAllowModalClose({
        ...guard,
        reason: "escape-key",
        escapeIntercepted: true,
      }),
      false
    );
    // Interception only applies to Escape, not to other paths.
    assert.equal(
      shouldAllowModalClose({
        ...guard,
        reason: "outside-press",
        escapeIntercepted: true,
      }),
      true
    );
  });
});

describe("transitionModalPresence (interruptible exit)", () => {
  it("user close animates first and notifies the parent only on completion", () => {
    const closing = transitionModalPresence(INITIAL_MODAL_PRESENCE, "request-close");
    assert.deepEqual(closing.state, { phase: "closing", origin: "internal" });
    assert.equal(closing.shouldNotifyParent, false);

    const done = transitionModalPresence(closing.state, "exit-complete");
    assert.deepEqual(done.state, { phase: "closed", origin: null });
    assert.equal(done.shouldNotifyParent, true);
  });

  it("reopening mid-exit reverses cleanly and cancels the pending notify", () => {
    const closing = transitionModalPresence(INITIAL_MODAL_PRESENCE, "request-close");
    const reopened = transitionModalPresence(closing.state, "reopen");
    assert.deepEqual(reopened.state, INITIAL_MODAL_PRESENCE);
    assert.equal(reopened.shouldNotifyParent, false);

    // A late exit-complete from the interrupted animation must not close it.
    const late = transitionModalPresence(reopened.state, "exit-complete");
    assert.deepEqual(late.state, INITIAL_MODAL_PRESENCE);
    assert.equal(late.shouldNotifyParent, false);
  });

  it("external close animates without echoing onClose back to the parent", () => {
    const closing = transitionModalPresence(INITIAL_MODAL_PRESENCE, "external-close");
    assert.deepEqual(closing.state, { phase: "closing", origin: "external" });
    const done = transitionModalPresence(closing.state, "exit-complete");
    assert.equal(done.shouldNotifyParent, false);
  });

  it("parent closing mid-exit drops the pending notification (no double onClose)", () => {
    const closing = transitionModalPresence(INITIAL_MODAL_PRESENCE, "request-close");
    const external = transitionModalPresence(closing.state, "external-close");
    assert.deepEqual(external.state, { phase: "closing", origin: "external" });
    const done = transitionModalPresence(external.state, "exit-complete");
    assert.equal(done.shouldNotifyParent, false);
  });

  it("repeated close requests and stray completions are no-ops", () => {
    const closing: ModalPresenceState = { phase: "closing", origin: "internal" };
    assert.deepEqual(transitionModalPresence(closing, "request-close").state, closing);
    const closed: ModalPresenceState = { phase: "closed", origin: null };
    assert.deepEqual(transitionModalPresence(closed, "request-close").state, closed);
    assert.equal(
      transitionModalPresence(closed, "exit-complete").shouldNotifyParent,
      false
    );
    // Rapid open/close/open cycles always land back at a clean open state.
    let state = INITIAL_MODAL_PRESENCE;
    for (let i = 0; i < 5; i += 1) {
      state = transitionModalPresence(state, "request-close").state;
      state = transitionModalPresence(state, "reopen").state;
    }
    assert.deepEqual(state, INITIAL_MODAL_PRESENCE);
  });
});

describe("modal motion timing budget", () => {
  it("exits stay inside the 180-280ms house budget (exits shorter than entrances)", () => {
    for (const ms of [MODAL_EXIT_MS, MODAL_BACKDROP_MS, TOAST_EXIT_MS]) {
      assert.ok(ms >= 180 && ms <= 280, `${ms}ms outside 180-280ms`);
    }
  });

  it("the stuck-exit fallback fires only after the exit would have finished", () => {
    assert.ok(MODAL_EXIT_FALLBACK_MS > MODAL_EXIT_MS);
  });

  // The JS constants mirror CSS literals in globals.css; without this
  // guard they drift (TOAST_EXIT_MS was 220 against a 180ms CSS exit,
  // holding an invisible toast mounted for 40ms). One source of truth
  // would need CSS custom properties read at runtime — until then the
  // mirror is enforced here.
  it("JS constants match the CSS literals they mirror", () => {
    const css = readFileSync(
      new URL("../../app/globals.css", import.meta.url),
      "utf8",
    );
    assert.match(
      css,
      new RegExp(`\\.animate-toast-out \\{\\s*animation: toast-out ${TOAST_EXIT_MS}ms`),
      "toast-out CSS duration must equal TOAST_EXIT_MS",
    );
    assert.match(
      css,
      new RegExp(
        `\\.modal-backdrop \\{[^}]*transition: opacity ${MODAL_BACKDROP_MS}ms`,
      ),
      "modal-backdrop CSS duration must equal MODAL_BACKDROP_MS",
    );
    assert.match(
      css,
      new RegExp(
        `\\.sheet-popup\\[data-ending-style\\] \\{[^}]*calc\\(var\\(--drawer-swipe-strength, 1\\) \\* ${MODAL_EXIT_MS}ms\\)`,
      ),
      "sheet exit CSS duration must equal MODAL_EXIT_MS",
    );
  });
});
