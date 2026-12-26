import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  DARK_CANVAS_COLOR,
  LIGHT_CANVAS_COLOR,
  resolveManifestColors,
} from "@/lib/manifest-colors";

/**
 * Issue #69: reduced transparency/motion, dark-mode plumbing, manifest
 * for both modes. The in-browser half (computed styles under emulated
 * media, manifest fetch per cookie) lives in
 * e2e/ui-reduced-transparency-dark.spec.ts; this suite pins the
 * CSS/source invariants inside `npm run verify`.
 */

const css = readFileSync(
  new URL("../../app/globals.css", import.meta.url),
  "utf8",
);
const srcDir = new URL("../../", import.meta.url).pathname;
const repoDir = join(srcDir, "..");

function readRepo(rel: string): string {
  return readFileSync(join(repoDir, rel), "utf8");
}

type Rgb = [number, number, number];

function hex(value: string): Rgb {
  const h = value.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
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

/** [light, dark] hex pair of a light-dark() token. */
function tokenPair(name: string): [Rgb, Rgb] {
  const match = css.match(
    new RegExp(
      `${name}:\\s*light-dark\\((#[0-9a-fA-F]{6}),\\s*(#[0-9a-fA-F]{6})\\)`,
    ),
  );
  assert.ok(match, `light-dark token ${name} not found`);
  return [hex(match[1]), hex(match[2])];
}

function mediaBlock(query: string): string {
  const start = css.indexOf(`@media (${query})`);
  assert.ok(start >= 0, `@media (${query}) not found`);
  // Blocks in this file are not nested at the top level except the
  // reduced-motion hover sub-block; slicing to the next top-level
  // section comment is enough for the assertions below.
  return css.slice(start);
}

describe("dark-mode plumbing: single token source (issue #69)", () => {
  it("every themed token is declared exactly once as light-dark()", () => {
    for (const name of [
      "--surface-canvas",
      "--surface-card-solid",
      "--ink-primary",
      "--ink-muted",
      "--brand-text",
      "--surface-control",
      "--ink-secondary",
    ]) {
      // Counted in the token section only: prefers-contrast legitimately
      // re-declares --ink-muted as an override further down.
      const tokenSection = css.slice(0, css.indexOf("@theme inline"));
      assert.equal(
        tokenSection.match(new RegExp(`${name}:`, "g"))?.length,
        1,
        `${name} must have a single declaration`,
      );
      tokenPair(name);
    }
    // No duplicated dark token block remains.
    assert.doesNotMatch(
      css,
      /:root:not\(\[data-theme="light"\]\) \{/,
    );
  });

  it("color-scheme resolves System vs manual choice", () => {
    assert.match(css, /:root \{\s*\/\*[\s\S]*?\*\/\s*color-scheme: light dark;/);
    assert.match(css, /:root\[data-theme="light"\] \{\s*color-scheme: light;/);
    assert.match(css, /:root\[data-theme="dark"\] \{\s*color-scheme: dark;/);
  });

  it("dark: variant follows manual choice, suppressed by manual Light", () => {
    assert.match(
      css,
      /@custom-variant dark \{\s*@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) & \{\s*@slot;\s*\}\s*\}\s*:root\[data-theme="dark"\] & \{\s*@slot;/,
    );
    // No component needs a dark: color override anymore: the former
    // consumers (VaultItemCard ring, McpBridgeCard emerald text) moved to
    // themed tokens, which is the point of the single token source. The
    // variant definition above stays for any future non-color use.
  });
});

describe("reduced transparency: glass becomes solid (issue #69)", () => {
  const block = mediaBlock("prefers-reduced-transparency: reduce");

  it("translucent surface/glass tokens fall back to solid tokens", () => {
    for (const decl of [
      "--surface-card: var(--surface-card-solid);",
      "--surface-subtle: var(--surface-control);",
      "--glass-bg: var(--surface-card-solid);",
      "--glass-bg-elevated: var(--surface-card-solid);",
      "--glass-bg-sheet: var(--surface-card-solid);",
      "--glass-surface: var(--surface-canvas);",
    ]) {
      assert.ok(block.includes(decl), `missing ${decl}`);
    }
    assert.match(block, /body::before \{\s*background-image: none;/);
  });

  it("no backdrop blur remains on glass chrome or modal dimming", () => {
    for (const selector of [
      ".glass-nav-rail",
      ".liquid-dock",
      ".liquid-sheet",
      ".glass-bar",
      ".liquid-pill-active",
      ".liquid-tab-indicator",
      ".modal-backdrop",
      ".modal-backdrop--strong",
      ".modal-backdrop--lightbox",
    ]) {
      assert.ok(block.includes(selector), `${selector} not covered`);
    }
    assert.match(block, /backdrop-filter: none;/);
  });

  it("text stays ≥4.5:1 on the solid fallbacks in both modes", () => {
    const cardSolid = tokenPair("--surface-card-solid");
    const canvas = tokenPair("--surface-canvas");
    for (const name of ["--ink-primary", "--ink-secondary", "--ink-muted", "--brand-text"]) {
      const [light, dark] = tokenPair(name);
      assert.ok(ratio(light, cardSolid[0]) >= 4.5, `${name} light on solid card`);
      assert.ok(ratio(light, canvas[0]) >= 4.5, `${name} light on canvas`);
      assert.ok(ratio(dark, cardSolid[1]) >= 4.5, `${name} dark on solid card`);
      assert.ok(ratio(dark, canvas[1]) >= 4.5, `${name} dark on canvas`);
    }
  });
});

describe("increased contrast (issue #69)", () => {
  it("prefers-contrast strengthens muted/secondary text and borders", () => {
    const block = mediaBlock("prefers-contrast: more");
    assert.match(block, /--ink-muted: light-dark\(#3d5069, #a9bccd\);/);
    assert.match(block, /--border-hairline: light-dark\(/);
    assert.match(block, /outline-width: 4px;/);
    // Stronger than the base muted token on the solid card, both modes.
    const cardSolid = tokenPair("--surface-card-solid");
    assert.ok(ratio(hex("#3d5069"), cardSolid[0]) > ratio(tokenPair("--ink-muted")[0], cardSolid[0]));
    assert.ok(ratio(hex("#a9bccd"), cardSolid[1]) > ratio(tokenPair("--ink-muted")[1], cardSolid[1]));
  });
});

describe("reduced motion covers sheet, spin, transitions globally (issue #69)", () => {
  // Anchor on the global-floor block itself: later reduced-motion blocks
  // (e.g. view transitions, #71) must not shadow it.
  const global = css.slice(css.indexOf("Reduced motion, global floor"));

  it("global floor kills transition/animation durations incl. utilities", () => {
    assert.match(global, /\*,\s*\*::before,\s*\*::after \{/);
    assert.match(global, /transition-duration: 0\.01ms !important;/);
    assert.match(global, /animation-duration: 0\.01ms !important;/);
    assert.match(global, /animation-iteration-count: 1 !important;/);
    assert.match(global, /scroll-behavior: auto !important;/);
  });

  it("spin/pulse loaders hold still", () => {
    assert.match(global, /\.animate-spin,\s*\.animate-pulse,/);
    assert.match(global, /animation: none !important;/);
  });

  it("sheet/dialog/backdrop/toast keep opacity-only 200ms crossfade", () => {
    assert.match(
      global,
      /\.sheet-popup,\s*\.dialog-popup,\s*\.modal-backdrop \{\s*transition-duration: 200ms !important;/,
    );
    assert.match(global, /\.animate-toast-in,\s*\.animate-toast-out \{\s*animation-duration: 200ms !important;/);
    // Dragging still tracks the finger 1:1.
    assert.match(global, /\.sheet-popup\[data-swiping\][\s\S]*?transition-duration: 0ms !important;/);
    // And the sheet itself is opacity-only (no slide) under reduced motion.
    const modal = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    assert.match(modal, /\.sheet-popup \{\s*transition: opacity 200ms ease;/);
  });
});

describe("manifest launch colors for both modes (issue #69)", () => {
  it("manual choice wins, then client hint, then light", () => {
    assert.deepEqual(resolveManifestColors("dark", "light"), {
      background_color: DARK_CANVAS_COLOR,
      theme_color: DARK_CANVAS_COLOR,
    });
    assert.deepEqual(resolveManifestColors("light", "dark"), {
      background_color: LIGHT_CANVAS_COLOR,
      theme_color: LIGHT_CANVAS_COLOR,
    });
    assert.equal(
      resolveManifestColors("system", "dark").background_color,
      DARK_CANVAS_COLOR,
    );
    assert.equal(
      resolveManifestColors(undefined, "dark").background_color,
      DARK_CANVAS_COLOR,
    );
    assert.equal(
      resolveManifestColors(undefined, undefined).background_color,
      LIGHT_CANVAS_COLOR,
    );
    assert.equal(
      resolveManifestColors("garbage", null).background_color,
      LIGHT_CANVAS_COLOR,
    );
  });

  it("manifest route reads cookie + hint; canvas colors match CSS tokens", () => {
    const manifest = readRepo("src/app/manifest.ts");
    assert.match(manifest, /cookies\(\)/);
    assert.match(manifest, /sec-ch-prefers-color-scheme/);
    assert.match(manifest, /resolveManifestColors/);
    const [lightCanvas, darkCanvas] = tokenPair("--surface-canvas");
    assert.deepEqual(hex(LIGHT_CANVAS_COLOR), lightCanvas);
    assert.deepEqual(hex(DARK_CANVAS_COLOR), darkCanvas);
  });

  it("theme choice is mirrored to the cookie before first paint and on toggle", () => {
    const layout = readRepo("src/app/layout.tsx");
    assert.match(layout, /document\.cookie="family-vault-theme="/);
    assert.match(layout, /meta\[name="theme-color"\]/);
    const theme = readRepo("src/lib/theme.ts");
    assert.match(theme, /THEME_COOKIE_NAME\}=\$\{pref\}/);
  });

  it("service worker never caches the per-theme manifest", () => {
    const sw = readRepo("public/sw.js");
    assert.doesNotMatch(sw, /PRECACHE_ASSETS = \[[^\]]*manifest/);
    assert.match(sw, /url\.pathname === "\/manifest\.webmanifest"/);
  });
});
