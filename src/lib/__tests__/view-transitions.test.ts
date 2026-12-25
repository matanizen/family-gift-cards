import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  canRunViewTransition,
  runVaultViewTransition,
  shouldRunViewTransition,
  vaultIdentityTransitionName,
  type ViewTransitionEnv,
} from "@/lib/view-transitions";

/**
 * Issue #71 card→detail shared element, after the list layout morph was
 * removed (slow ghosting + dock flattened in the root snapshot on
 * device). The measurable in-browser half (instant filter with a stable
 * dock, morph pairing, reduced-motion/unsupported fallbacks) lives in
 * e2e/ui-view-transitions.spec.ts; this suite pins the pure
 * naming/gate logic and the CSS invariants inside `verify`.
 */

const css = readFileSync(
  new URL("../../app/globals.css", import.meta.url),
  "utf8"
);
const workspace = readFileSync(
  new URL("../../components/VaultWorkspace.tsx", import.meta.url),
  "utf8"
);

describe("transition names", () => {
  it("are valid custom-idents even for UUIDs starting with a digit", () => {
    const name = vaultIdentityTransitionName(
      "3f9a1c2e-1111-4222-8333-444455556666"
    );
    assert.match(name, /^[a-zA-Z_][a-zA-Z0-9_-]*$/);
    assert.ok(name.startsWith("vault-identity-"));
  });

  it("sanitize punctuation and stay unique per raw id", () => {
    const a = vaultIdentityTransitionName("item.1/2");
    const b = vaultIdentityTransitionName("item-1-2");
    assert.match(a, /^[a-zA-Z_][a-zA-Z0-9_-]*$/);
    assert.notEqual(a, b, "ids that sanitize alike must not collide");
    assert.equal(a, vaultIdentityTransitionName("item.1/2"), "stable per id");
  });

});

describe("gate", () => {
  it("runs only when supported, motion allowed, and visible", () => {
    assert.equal(
      shouldRunViewTransition({
        supported: true,
        reducedMotion: false,
        visible: true,
      }),
      true
    );
    assert.equal(
      shouldRunViewTransition({
        supported: false,
        reducedMotion: false,
        visible: true,
      }),
      false,
      "unsupported browser (Safari < 18) falls back"
    );
    assert.equal(
      shouldRunViewTransition({
        supported: true,
        reducedMotion: true,
        visible: true,
      }),
      false,
      "reduced motion disables movement entirely"
    );
    assert.equal(
      shouldRunViewTransition({
        supported: true,
        reducedMotion: false,
        visible: false,
      }),
      false
    );
  });
});

function fakeEnv(overrides: Partial<ViewTransitionEnv> = {}) {
  const kinds: Array<string | null> = [];
  const env: ViewTransitionEnv = {
    supported: true,
    reducedMotion: false,
    visible: true,
    startViewTransition: (update) => {
      update();
      return { finished: Promise.resolve(), ready: Promise.resolve() };
    },
    setKind: (kind) => kinds.push(kind),
    ...overrides,
  };
  return { env, kinds };
}

describe("runVaultViewTransition", () => {
  it("runs the update immediately when unsupported / reduced-motion", () => {
    for (const overrides of [
      { supported: false, startViewTransition: undefined },
      { reducedMotion: true },
    ] satisfies Array<Partial<ViewTransitionEnv>>) {
      const { env, kinds } = fakeEnv(overrides);
      let updates = 0;
      const started = runVaultViewTransition("detail", () => updates++, env);
      assert.equal(started, false);
      assert.equal(updates, 1, "update still runs exactly once");
      assert.deepEqual(kinds, [], "kind tag never set on fallback");
      assert.equal(canRunViewTransition(env), false);
    }
  });

  it("tags the kind during the transition and clears it on settle", async () => {
    const { env, kinds } = fakeEnv();
    let updates = 0;
    const started = runVaultViewTransition("detail", () => updates++, env);
    assert.equal(started, true);
    assert.equal(updates, 1);
    assert.deepEqual(kinds, ["detail"]);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(kinds, ["detail", null]);
  });

  it("a skipped transition does not clear a newer transition's tag", async () => {
    let settleFirst!: () => void;
    const first = new Promise<void>((resolve) => (settleFirst = resolve));
    const { env, kinds } = fakeEnv({
      startViewTransition: (update) => {
        update();
        return { finished: first, ready: Promise.reject(new Error("skip")) };
      },
    });
    runVaultViewTransition("detail", () => {}, env);
    // Second transition needs its own finished promise; swap the
    // implementation before the next call.
    env.startViewTransition = (update) => {
      update();
      return { finished: new Promise<void>(() => {}) };
    };
    runVaultViewTransition("detail", () => {}, env);
    settleFirst();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(
      kinds,
      ["detail", "detail"],
      "first settle must not strip the second transition's tag"
    );
  });

  it("falls back to the plain update if startViewTransition throws", () => {
    const { env, kinds } = fakeEnv({
      startViewTransition: () => {
        throw new Error("embedder quirk");
      },
    });
    let updates = 0;
    const started = runVaultViewTransition("detail", () => updates++, env);
    assert.equal(started, false);
    assert.equal(updates, 1);
    assert.deepEqual(kinds, ["detail", null]);
  });

  it("never runs the update twice if the throw comes after it", () => {
    const { env } = fakeEnv({
      startViewTransition: (update) => {
        update();
        throw new Error("late quirk");
      },
    });
    let updates = 0;
    const started = runVaultViewTransition("detail", () => updates++, env);
    assert.equal(started, false);
    assert.equal(updates, 1);
  });
});

describe("CSS / workspace invariants", () => {
  it("suppresses the root crossfade and lets clicks through the overlay", () => {
    assert.match(css, /::view-transition\s*\{\s*pointer-events:\s*none/);
    assert.match(
      css,
      /::view-transition-old\(root\)[\s\S]*?animation:\s*none/,
      "header/dock/filter bar must not crossfade as one page image"
    );
  });

  it("kills view-transition animation under reduced motion in CSS too", () => {
    assert.match(
      css,
      /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?::view-transition-group\(\*\)[\s\S]*?animation:\s*none !important/
    );
  });

  it("no list layout transition remains (instant filter, stable dock)", () => {
    assert.doesNotMatch(css, /data-vt-kind="list"/);
    assert.doesNotMatch(css, /vt-stagger/);
    assert.doesNotMatch(css, /vault-card-vt/);
    assert.doesNotMatch(
      workspace,
      /runVaultViewTransition\("list"/,
      "filter/sort/tag must not snapshot the page (dock included)"
    );
  });

  it("entering cards fade in briefly, opacity only, reduced-motion off", () => {
    assert.match(
      css,
      /\.vault-card-enter\s*\{\s*animation:\s*vault-card-enter 140ms/
    );
    assert.match(
      css,
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.vault-card-enter \{\s*animation:\s*none/
    );
  });

  it("the grid no longer remounts on filter change", () => {
    assert.doesNotMatch(
      workspace,
      /key=\{`\$\{voucherFilter\}/,
      "filter-keyed remount wrapper was the flash this issue removes"
    );
    assert.doesNotMatch(workspace, /animate-tab-panel-in/);
  });
});
