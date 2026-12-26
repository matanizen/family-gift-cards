import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  INITIAL_SCROLL_CHROME,
  SCROLL_CHROME,
  nextScrollChrome,
  type ScrollChromeState,
} from "@/lib/scroll-chrome";

/**
 * Issue #70: shrinking dock/header, floating capsule. (The scroll-edge
 * fade was removed entirely after device feedback — see guards below.)
 * The state machine is exercised as scroll sequences; the chrome tint is
 * checked at the acceptance criterion's worst cases — pure black and
 * pure white content scrolling beneath the glass, both modes.
 */

function run(
  positions: number[],
  options?: Parameters<typeof nextScrollChrome>[2],
): ScrollChromeState {
  return positions.reduce(
    (state, y) => nextScrollChrome(state, y, options),
    INITIAL_SCROLL_CHROME,
  );
}

describe("scroll chrome state machine (#70)", () => {
  it("stays expanded near the top and during a short scroll", () => {
    assert.equal(run([0, 10, 24]).compact, false);
    // Past the top zone but short of compactAfter: still expanded.
    assert.equal(run([0, 40, 80, 96]).compact, false);
  });

  it("compacts on a sustained scroll down past the threshold", () => {
    assert.equal(run([0, 60, 120, 200]).compact, true);
    // Slow steady scroll accumulates from the trough.
    assert.equal(run([0, 30, 60, 90, 120, 150]).compact, true);
  });

  it("does not flap on jitter around the compact point", () => {
    const compact = run([0, 200, 400]);
    assert.equal(compact.compact, true);
    // Small up/down wiggles (< upDelta from the peak) keep it compact.
    let state = compact;
    for (const y of [390, 405, 392, 410, 398]) {
      state = nextScrollChrome(state, y);
      assert.equal(state.compact, true, `y=${y}`);
    }
  });

  it("restores on a deliberate scroll up, and always at the top", () => {
    const compact = run([0, 200, 400]);
    assert.equal(nextScrollChrome(compact, 400 - SCROLL_CHROME.upDelta).compact, false);
    assert.equal(nextScrollChrome(compact, 0).compact, false);
    // iOS rubber-banding (negative scrollY) counts as the top.
    assert.equal(nextScrollChrome(compact, -30).compact, false);
  });

  it("measures restore from the peak, not the compact point", () => {
    // Compact at 150, keep going to 900, then up 20: still compact,
    // because the upward run from the peak is < upDelta.
    const deep = run([0, 150, 900]);
    assert.equal(nextScrollChrome(deep, 880).compact, true);
    assert.equal(nextScrollChrome(deep, 860).compact, false);
  });

  it("never compacts under reduced motion or while focus is inside", () => {
    assert.equal(run([0, 200, 600], { reducedMotion: true }).compact, false);
    assert.equal(run([0, 200, 600], { forceExpanded: true }).compact, false);
    // Force also restores an already-compact chrome immediately.
    const compact = run([0, 200, 600]);
    assert.equal(
      nextScrollChrome(compact, 600, { forceExpanded: true }).compact,
      false,
    );
  });

  it("requires a fresh downward run after the force lifts", () => {
    // Held expanded at y=600 while typing; on blur, staying at 600 or
    // drifting a few px must not compact from a stale trough.
    const held = run([0, 200, 600], { forceExpanded: true });
    assert.equal(nextScrollChrome(held, 600).compact, false);
    assert.equal(nextScrollChrome(held, 630).compact, false);
    assert.equal(nextScrollChrome(held, 660).compact, true);
  });

});

/* --- Chrome tint contrast over extreme content beneath the glass --- */

const css = readFileSync(
  new URL("../../app/globals.css", import.meta.url),
  "utf8",
);

type Rgb = [number, number, number];

function hex(value: string): Rgb {
  const h = value.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

// Tokens are single light-dark(light, dark) declarations (issue #69).
function token(mode: "light" | "dark", name: string): Rgb {
  const match = css.match(
    new RegExp(
      `${name}:\\s*light-dark\\((#[0-9a-fA-F]{6}),\\s*(#[0-9a-fA-F]{6})\\)`,
    ),
  );
  assert.ok(match, `light-dark token ${name} not found`);
  return hex(mode === "light" ? match[1] : match[2]);
}

function rgbaToken(
  mode: "light" | "dark",
  name: string,
): { rgb: Rgb; alpha: number } {
  const rgba = "rgba\\(\\s*(\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([0-9.]+)\\)";
  const match = css.match(
    new RegExp(`${name}:\\s*light-dark\\(${rgba},\\s*${rgba}\\)`),
  );
  assert.ok(match, `light-dark rgba token ${name} not found`);
  const offset = mode === "light" ? 1 : 5;
  return {
    rgb: [
      Number(match[offset]),
      Number(match[offset + 1]),
      Number(match[offset + 2]),
    ],
    alpha: Number(match[offset + 3]),
  };
}

function composite(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  return fg.map((v, i) => Math.round(v * alpha + bg[i] * (1 - alpha))) as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function ratio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
// Every text/icon token rendered directly on the header capsule or dock:
// title (ink), dock labels (ink-secondary / brand-text), subtitle
// (ink-muted). Search/orbs sit on solid control surfaces, not the glass.
const CHROME_TEXT = ["--ink-primary", "--ink-secondary", "--ink-muted", "--brand-text"];

for (const mode of ["light", "dark"] as const) {
  describe(`${mode} chrome tint over extreme content (#70)`, () => {
    const chrome = rgbaToken(mode, "--chrome-bg");
    for (const [underLabel, under] of [
      ["pure black", BLACK],
      ["pure white", WHITE],
    ] as const) {
      it(`all chrome text ≥ 4.5:1 over ${underLabel} beneath`, () => {
        const bg = composite(chrome.rgb, chrome.alpha, under);
        for (const name of CHROME_TEXT) {
          const fg = token(mode, name);
          assert.ok(
            ratio(fg, bg) >= 4.5,
            `${mode} ${name} over chrome/${underLabel} is ${ratio(fg, bg).toFixed(2)}:1`,
          );
        }
      });
    }
  });
}

describe("scroll chrome CSS guards (#70)", () => {
  it("no scroll-edge fade anywhere (removed after device feedback)", () => {
    assert.doesNotMatch(css, /scroll-edge-fade/);
    for (const file of ["VaultHeader.tsx", "VaultBottomDock.tsx"]) {
      const src = readFileSync(
        new URL(`../../components/vault/${file}`, import.meta.url),
        "utf8",
      );
      assert.doesNotMatch(src, /scroll-edge-fade/);
    }
    // Separation without the fade: capsule/dock keep border + shadow.
    assert.match(css, /\.chrome-capsule \{[^}]*border:/);
    assert.match(css, /\.chrome-capsule \{[^}]*box-shadow:/);
    assert.match(css, /\.liquid-dock \{[^}]*box-shadow:/);
  });

  it("header reserves the expanded height so content cannot jump", () => {
    const header = css.match(/\.vault-header \{([^}]*)\}/);
    assert.ok(header, ".vault-header missing");
    // Single-row mobile header (search orb morphs in-row): 4.625rem.
    assert.match(header[1], /height:\s*calc\(4\.625rem/);
  });

  it("reduced transparency solids the capsule", () => {
    const block = css.slice(css.indexOf("prefers-reduced-transparency"));
    assert.match(block, /\.chrome-capsule/);
  });

  it("reduced motion kills chrome transitions", () => {
    // Several reduced-motion blocks exist (#69 added a global floor
    // after the chrome one); the chrome rules must live in one of them.
    const blocks = css.split("prefers-reduced-motion: reduce").slice(1);
    assert.ok(
      blocks.some(
        (block) =>
          /\.chrome-capsule/.test(block) &&
          /\.chrome-collapse/.test(block) &&
          /transition:\s*none/.test(block),
      ),
      "no reduced-motion block kills chrome transitions",
    );
  });

  it("dock and header expose their state and keep 44px floors", () => {
    const header = readFileSync(
      new URL("../../components/vault/VaultHeader.tsx", import.meta.url),
      "utf8",
    );
    const dock = readFileSync(
      new URL("../../components/vault/VaultBottomDock.tsx", import.meta.url),
      "utf8",
    );
    assert.match(header, /data-scroll-chrome/);
    assert.match(dock, /data-scroll-chrome/);
    // Dock buttons keep an explicit 44px floor in the compact state;
    // header search/orbs are h-11 (44px) and never shrink.
    assert.match(dock, /min-h-11/);
    assert.match(header, /h-11 w-full/);
    assert.doesNotMatch(header, /className="[^"]*border-b/);
  });


  it("tab switch expands chrome synchronously, indicator keeps gliding", () => {
    assert.match(css, /\[data-instant="true"\] \.dock-shrink/);
    // Labels fade (opacity only) while layout snaps: no layout motion
    // under the pill, no hard pop either.
    assert.match(
      css,
      /\[data-instant="true"\] \.chrome-collapse \{\s*transition:\s*opacity/,
    );
    const hook = readFileSync(
      new URL("../../hooks/useScrollChrome.ts", import.meta.url),
      "utf8",
    );
    // Explicit synchronous notify, not scroll-jump inference (which
    // missed shallow scrolls and snapped mid-glide on deep ones).
    assert.match(hook, /notifyScrollChromeTabSwitch/);
    assert.doesNotMatch(hook, /> 320/);
    const workspace = readFileSync(
      new URL("../../components/VaultWorkspace.tsx", import.meta.url),
      "utf8",
    );
    const notifyAt = workspace.indexOf("notifyScrollChromeTabSwitch()");
    const setTabAt = workspace.indexOf("setActiveTab(id)");
    assert.ok(notifyAt > -1 && setTabAt > -1 && notifyAt < setTabAt);
    // Tap-focus must not force-expand chrome; keyboard focus only.
    for (const file of ["VaultHeader.tsx", "VaultBottomDock.tsx"]) {
      const src = readFileSync(
        new URL(`../../components/vault/${file}`, import.meta.url),
        "utf8",
      );
      assert.match(src, /matches\(":focus-visible"\)/);
    }
  });
});
