import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

/**
 * WCAG AA contrast guard for the design tokens in globals.css (issue #61).
 * Ratios use the WCAG 2.2 relative-luminance formula, compositing translucent
 * surfaces (glass, *-soft tints, hero radial) over the backgrounds they
 * actually sit on. Normal text must stay ≥ 4.5:1.
 */

const css = readFileSync(
  new URL("../../app/globals.css", import.meta.url),
  "utf8",
);
// Tokens are single light-dark(light, dark) declarations (issue #69):
// plain token()/rgbaToken() read the light value, the dark* variants the
// dark one.

type Rgb = [number, number, number];

function hex(value: string): Rgb {
  const h = value.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function token(source: string, name: string): Rgb {
  const match = source.match(new RegExp(`${name}:\\s*(?:light-dark\\()?\\s*(#[0-9a-fA-F]{6})`));
  assert.ok(match, `token ${name} not found`);
  return hex(match[1]);
}

function darkToken(source: string, name: string): Rgb {
  const match = source.match(
    new RegExp(`${name}:\\s*light-dark\\([^,]+,\\s*(#[0-9a-fA-F]{6})\\)`),
  );
  assert.ok(match, `dark token ${name} not found`);
  return hex(match[1]);
}

function rgbaToken(source: string, name: string): { rgb: Rgb; alpha: number } {
  const match = source.match(
    new RegExp(
      `${name}:\\s*(?:light-dark\\()?\\s*rgba\\(\\s*(\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([0-9.]+)\\)`,
    ),
  );
  assert.ok(match, `rgba token ${name} not found`);
  return {
    rgb: [Number(match[1]), Number(match[2]), Number(match[3])],
    alpha: Number(match[4]),
  };
}

function darkRgbaToken(
  source: string,
  name: string,
): { rgb: Rgb; alpha: number } {
  const match = source.match(
    new RegExp(
      `${name}:\\s*light-dark\\(rgba\\([^)]+\\),\\s*rgba\\(\\s*(\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([0-9.]+)\\)\\)`,
    ),
  );
  assert.ok(match, `dark rgba token ${name} not found`);
  return {
    rgb: [Number(match[1]), Number(match[2]), Number(match[3])],
    alpha: Number(match[4]),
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

const WHITE: Rgb = [255, 255, 255];
const AA = 4.5;

describe("light-mode text tokens (issue #61)", () => {
  const canvas = token(css, "--surface-canvas");
  const glassBg = rgbaToken(css, "--glass-bg");
  const glass = composite(glassBg.rgb, glassBg.alpha, canvas);

  const cases: Array<[string, string, string | null]> = [
    // [text token, label, soft tint token it sits on]
    ["--ink-muted", "ink-muted", null],
    ["--brand-text", "brand-text", "--brand-soft"],
    ["--accent-gold", "gold", "--accent-gold-soft"],
    ["--status-success", "success", "--status-success-soft"],
    ["--status-warning", "warning", "--status-warning-soft"],
    ["--status-danger", "danger", "--status-danger-soft"],
  ];

  for (const [name, label, softName] of cases) {
    it(`${label} is ≥ ${AA}:1 on white, canvas, glass${softName ? ", and its soft tint" : ""}`, () => {
      const fg = token(css, name);
      const backgrounds: Array<[string, Rgb]> = [
        ["white", WHITE],
        ["canvas", canvas],
        ["glass over canvas", glass],
      ];
      if (softName) {
        const soft = rgbaToken(css, softName);
        backgrounds.push([
          `${softName} over canvas`,
          composite(soft.rgb, soft.alpha, canvas),
        ]);
        backgrounds.push([
          `${softName} over glass`,
          composite(soft.rgb, soft.alpha, glass),
        ]);
      }
      for (const [bgLabel, bg] of backgrounds) {
        assert.ok(
          ratio(fg, bg) >= AA,
          `${label} on ${bgLabel} is ${ratio(fg, bg).toFixed(2)}:1`,
        );
      }
    });
  }
});

describe("muted text on the subtle surface (docs/DESIGN.md §4)", () => {
  // Regression guard: dark ink-muted on --surface-subtle over the dark
  // card was 4.15:1 (below AA) at the four chip call sites
  // (MobileHeaderMenu, VaultItemCard, VaultSettingsModal,
  // VaultFilterBar). The dark token was lightened to fix the pair
  // itself rather than each call site, so the pair is guarded here.
  it("light ink-muted is ≥ AA on subtle over canvas and over white", () => {
    const subtle = rgbaToken(css, "--surface-subtle");
    const canvas = token(css, "--surface-canvas");
    for (const [label, bg] of [
      ["subtle over canvas", composite(subtle.rgb, subtle.alpha, canvas)],
      ["subtle over white", composite(subtle.rgb, subtle.alpha, WHITE)],
    ] as Array<[string, Rgb]>) {
      assert.ok(
        ratio(token(css, "--ink-muted"), bg) >= AA,
        `light ink-muted on ${label}: ${ratio(token(css, "--ink-muted"), bg).toFixed(2)}:1`,
      );
    }
  });

  it("dark ink-muted is ≥ AA on subtle over the dark card and canvas", () => {
    const subtle = darkRgbaToken(css, "--surface-subtle");
    const card = darkToken(css, "--surface-card-solid");
    const canvas = darkToken(css, "--surface-canvas");
    for (const [label, bg] of [
      ["subtle over dark card", composite(subtle.rgb, subtle.alpha, card)],
      ["subtle over dark canvas", composite(subtle.rgb, subtle.alpha, canvas)],
      // Chips also render at bg-subtle/80 and /90 (alpha scaled down,
      // background closer to the card, ratio higher) — guard one anyway
      // so a future alpha change cannot silently break the pair.
      [
        "subtle/80 over dark card",
        composite(subtle.rgb, subtle.alpha * 0.8, card),
      ],
    ] as Array<[string, Rgb]>) {
      assert.ok(
        ratio(darkToken(css, "--ink-muted"), bg) >= AA,
        `dark ink-muted on ${label}: ${ratio(darkToken(css, "--ink-muted"), bg).toFixed(2)}:1`,
      );
    }
  });
});

describe("solid fills carrying white text (both modes)", () => {
  for (const name of [
    "--brand-solid",
    "--brand-solid-hover",
    "--danger-solid",
    "--success-solid",
    "--warning-solid",
    "--gold-solid",
    "--whatsapp-solid",
  ]) {
    it(`white on ${name} is ≥ ${AA}:1, incl. hover:opacity-90 over white`, () => {
      const fill = token(css, name);
      assert.ok(ratio(WHITE, fill) >= AA, `${name}: ${ratio(WHITE, fill)}`);
      const hovered = composite(fill, 0.9, WHITE);
      assert.ok(
        ratio(WHITE, hovered) >= AA,
        `${name} at opacity-90: ${ratio(WHITE, hovered).toFixed(2)}:1`,
      );
    });
  }
});

describe("dark-mode text tokens do not regress", () => {
  const card = darkToken(css, "--surface-card-solid");

  it("brand-text passes on brand-soft over the dark card", () => {
    const soft = darkRgbaToken(css, "--brand-soft");
    const bg = composite(soft.rgb, soft.alpha, card);
    assert.ok(ratio(darkToken(css, "--brand-text"), bg) >= AA);
  });

  for (const name of [
    "--ink-muted",
    "--accent-gold",
    "--status-success",
    "--status-warning",
    "--status-danger",
  ]) {
    it(`${name} is ≥ ${AA}:1 on the dark card`, () => {
      assert.ok(ratio(darkToken(css, name), card) >= AA);
    });
  }
});

describe("hero and primary-button gradients", () => {
  it("white hero label passes over the lightest hero point (radial over lightest stop)", () => {
    const hero = css.slice(css.indexOf(".hero-surface"));
    const radial = hero.match(
      /radial-gradient\(85% 95% at 18% 8%, rgba\((\d+), (\d+), (\d+), ([0-9.]+)\)/,
    );
    const stops = [...hero.matchAll(/linear-gradient\(142deg, (#[0-9a-f]{6})/g)];
    assert.ok(radial && stops.length > 0, "hero gradient not found");
    const lightest = composite(
      [Number(radial[1]), Number(radial[2]), Number(radial[3])],
      Number(radial[4]),
      hex(stops[0][1]),
    );
    assert.ok(
      ratio(WHITE, lightest) >= AA,
      `hero label: ${ratio(WHITE, lightest).toFixed(2)}:1`,
    );
    // Expiry capsule: #FFE08A on rgba(58,42,0,0.55) over that lightest point,
    // and at the lighter hover alpha 0.45.
    for (const alpha of [0.55, 0.45]) {
      const capsule = composite([58, 42, 0], alpha, lightest);
      assert.ok(ratio(hex("#ffe08a"), capsule) >= AA);
      assert.ok(ratio(WHITE, capsule) >= AA);
    }
  });

  it("white primary-button text passes at the lightest stop, hover-brightened", () => {
    const btn = css.slice(css.indexOf(".liquid-brand-btn"));
    const stop = btn.match(/linear-gradient\(\s*155deg,\s*(#[0-9a-f]{6})/);
    assert.ok(stop, "brand button gradient not found");
    const lightest = hex(stop[1]);
    assert.ok(ratio(WHITE, lightest) >= AA);
    const brightened = lightest.map((v) =>
      Math.min(255, Math.round(v * 1.05)),
    ) as Rgb;
    assert.ok(
      ratio(WHITE, brightened) >= AA,
      `hover: ${ratio(WHITE, brightened).toFixed(2)}:1`,
    );
  });
});
