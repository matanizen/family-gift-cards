import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  cardSwipeAction,
  pinchScale,
  pointerDistance,
  pullProgress,
  swipeOffset,
} from "@/lib/gestures";

/**
 * Motion/haptics/icons (issue #76): real spring curve, swipe +
 * pull-to-refresh + pinch math, self-built switch haptics on 3–4 key
 * actions, filled active tab icon, no icon-set swap. The measured
 * in-browser half is in e2e/ui-motion-haptics.spec.ts.
 */

const srcDir = new URL("../../", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(srcDir, rel), "utf8");

describe("gesture math (#76)", () => {
  it("card swipe: left=cashier (forward in RTL), right=copy", () => {
    assert.equal(cardSwipeAction(-72), "cashier");
    assert.equal(cardSwipeAction(-200), "cashier");
    assert.equal(cardSwipeAction(72), "copy");
    assert.equal(cardSwipeAction(71), null);
    assert.equal(cardSwipeAction(-71), null);
    assert.equal(cardSwipeAction(0), null);
  });

  it("swipe offset rubber-bands past the limit", () => {
    assert.equal(swipeOffset(50), 50);
    assert.ok(swipeOffset(300) < 300);
    assert.ok(swipeOffset(300) > swipeOffset(200));
    assert.equal(swipeOffset(-300), -swipeOffset(300));
  });

  it("pull progress clamps 0..1 at the 80px threshold", () => {
    assert.equal(pullProgress(0), 0);
    assert.equal(pullProgress(40), 0.5);
    assert.equal(pullProgress(80), 1);
    assert.equal(pullProgress(400), 1);
    assert.equal(pullProgress(-10), 0);
  });

  it("pinch scale follows finger ratio, clamped [1, max]", () => {
    assert.equal(pinchScale(1, 100, 200, 3), 2);
    assert.equal(pinchScale(2, 100, 50, 3), 1);
    assert.equal(pinchScale(1, 100, 900, 3), 3);
    assert.equal(pinchScale(1.5, 0, 100, 3), 1.5);
    assert.equal(pointerDistance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  });
});

describe("motion & haptics wiring (#76)", () => {
  it("spring is a real linear() curve with overshoot, sheet/tab use it", () => {
    const css = read("app/globals.css");
    const spring = css.match(/--ease-spring: linear\(([^)]+)\)/);
    assert.ok(spring, "linear() spring missing");
    const points = spring[1].split(",").map((p) => parseFloat(p));
    assert.ok(points.length >= 20, "spring under-sampled");
    assert.equal(points[0], 0);
    assert.equal(points[points.length - 1], 1);
    assert.ok(Math.max(...points) > 1.02, "no overshoot — not a spring");
    assert.ok(Math.max(...points) < 1.08, "overshoot too wild");
    // Fallback for browsers without linear().
    assert.match(css, /--ease-spring: cubic-bezier\(0\.28, 1\.06, 0\.36, 1\);/);
    // Sheet enter + tab indicator ride the spring; sheet exit does not.
    assert.match(css, /\.sheet-popup \{[^}]*transform 340ms var\(--ease-spring\)/);
    assert.match(
      css,
      /\.sheet-popup\[data-ending-style\] \{[^}]*transition-timing-function: var\(--ease-house\)/,
    );
    assert.match(css, /\.liquid-tab-indicator \{[^}]*var\(--ease-spring\)/);
  });

  it("haptics: self-built switch, key actions only, no dependency", () => {
    const haptics = read("lib/haptics.ts");
    assert.match(haptics, /setAttribute\("switch", ""\)/);
    assert.match(haptics, /aria-hidden/);
    assert.match(haptics, /tabIndex = -1/);
    assert.match(haptics, /prefers-reduced-motion/);
    const pkg = JSON.parse(read("../package.json"));
    assert.ok(!("web-haptics" in pkg.dependencies), "web-haptics adopted");
    assert.ok(!("motion" in pkg.dependencies), "Motion adopted");
    assert.ok(!("framer-motion" in pkg.dependencies));
    // Call sites: tab switch + copy (VaultWorkspace), card swipe
    // threshold (VaultItemCard), pull-to-refresh (hook). Exactly 4.
    const sites =
      (read("components/VaultWorkspace.tsx").match(/hapticTick\(\)/g) ?? [])
        .length +
      (read("components/VaultItemCard.tsx").match(/hapticTick\(\)/g) ?? [])
        .length +
      (read("hooks/usePullToRefresh.ts").match(/hapticTick\(\)/g) ?? [])
        .length;
    assert.equal(sites, 4);
  });

  it("active tab icon filled; Lucide kept and current", () => {
    for (const file of [
      "components/vault/VaultBottomDock.tsx",
      "components/vault/VaultDesktopSidebar.tsx",
    ]) {
      assert.match(
        read(file),
        /fill=\{active \? "currentColor" : "none"\}/,
        file,
      );
    }
    const pkg = JSON.parse(read("../package.json"));
    assert.match(pkg.dependencies["lucide-react"], /1\.96/);
  });

  it("image zoom is transform-based with pinch, not width", () => {
    const viewer = read("components/AttachmentViewerModal.tsx");
    assert.match(viewer, /pinchScale\(/);
    assert.match(viewer, /scale\(\$\{zoom\}\)/);
    assert.doesNotMatch(viewer, /transition-\[width\]/);
    assert.doesNotMatch(viewer, /width: `\$\{zoom/);
  });
});
