import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  buildDisplacementPixels,
  isChromiumEngine,
} from "@/lib/glass-refraction";

/**
 * Glass material refinement (issue #72): continuous specular rim, sharper
 * blur, tint restraint, Chromium-only refraction. CSS assertions are
 * measurable proxies (blur radii, rim wiring, contrast ratios); the
 * engine gate and displacement map are exercised as pure functions.
 */

const css = readFileSync(
  new URL("../../app/globals.css", import.meta.url),
  "utf8",
);
const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

type Rgb = [number, number, number];
const hex = (v: string): Rgb => [
  parseInt(v.slice(1, 3), 16),
  parseInt(v.slice(3, 5), 16),
  parseInt(v.slice(5, 7), 16),
];
// Tokens are single light-dark(light, dark) values since issue #69.
function rgbaToken(
  source: string,
  name: string,
  mode: "light" | "dark" = "light",
) {
  const rgba = String.raw`rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([0-9.]+)\)`;
  const m = source.match(
    new RegExp(`${name}:\\s*light-dark\\(\\s*${rgba},\\s*${rgba}\\)`),
  );
  assert.ok(m, `light-dark rgba token ${name} not found`);
  const i = mode === "light" ? 1 : 5;
  return {
    rgb: [Number(m[i]), Number(m[i + 1]), Number(m[i + 2])] as Rgb,
    alpha: Number(m[i + 3]),
  };
}
const composite = (fg: Rgb, a: number, bg: Rgb): Rgb =>
  fg.map((v, i) => Math.round(v * a + bg[i] * (1 - a))) as Rgb;
function ratio(a: Rgb, b: Rgb): number {
  const lum = (rgb: Rgb) =>
    rgb
      .map((v) => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      })
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

describe("sharper blur, rim carries the material (#72)", () => {
  it("blur tokens are ≤20px and every glass primitive uses them", () => {
    for (const name of ["--glass-blur-nav", "--glass-blur-dock", "--glass-blur-sheet"]) {
      const m = css.match(new RegExp(`${name}:\\s*(\\d+)px`));
      assert.ok(m, `${name} missing`);
      assert.ok(Number(m[1]) <= 20, `${name} is ${m[1]}px`);
    }
    assert.doesNotMatch(css, /blur\((2[6-9]|3\d)px\)/);
    // Literals, not var(): LightningCSS drops backdrop-filter values
    // with var() inside saturate()/blur() (caught by e2e computed style).
    assert.doesNotMatch(css, /(saturate|blur)\(var\(/);
    // Standard property alone: LightningCSS dedups an identical
    // -webkit- pair to only the prefixed form, which Chromium ignores.
    assert.doesNotMatch(css, /-webkit-backdrop-filter/);
    const expectedBlur: Record<string, string> = {
      ".glass-nav-rail": "16",
      ".liquid-dock": "18",
      ".liquid-sheet": "20",
      ".chrome-capsule": "16",
    };
    for (const [cls, blur] of Object.entries(expectedBlur)) {
      const block = css.slice(css.indexOf(`${cls} {`));
      assert.match(
        block.slice(0, 600),
        new RegExp(`backdrop-filter: saturate\\(180%\\) blur\\(${blur}px\\)`),
        cls,
      );
    }
  });

  it("rim is one gradient from specular + outer tokens, painted into the border", () => {
    assert.match(css, /--glass-rim: linear-gradient\(/);
    assert.match(css, /--glass-rim:[\s\S]*?var\(--glass-specular\)[\s\S]*?var\(--glass-border-outer\)/);
    // Gradient border-box + fill padding-box, gated on color-mix support
    // so older WebKit keeps the plain border instead of losing the fill.
    assert.match(css, /@supports \(background: color-mix\(in srgb, red 50%, transparent\)\)/);
    assert.match(css, /linear-gradient\(var\(--glass-fill\), var\(--glass-fill\)\) padding-box,\s*var\(--glass-rim\) border-box/);
    for (const cls of [".glass-nav-rail", ".liquid-dock", ".liquid-sheet", ".chrome-capsule", ".liquid-pill-active"]) {
      const block = css.slice(css.indexOf(`${cls} {`), css.indexOf(`${cls} {`) + 900);
      assert.match(block, /--glass-fill:/, `${cls} must name its fill`);
      assert.match(block, /0 0 0 1px var\(--glass-border-outer\)/, `${cls} outer hairline`);
    }
  });

  it("glass stays on the navigation/control layer only (#64)", () => {
    for (const cls of [".surface-card", ".vault-card", ".hero-surface"]) {
      const start = css.indexOf(`${cls} {`);
      const block = css.slice(start, css.indexOf("}", start));
      assert.doesNotMatch(block, /backdrop-filter/, `${cls} must stay solid`);
    }
  });
});

describe("chrome contrast with sharper blur (#72)", () => {
  it("dock labels ≥4.5:1 over pure black (light) and pure white (dark)", () => {
    const lightDock = rgbaToken(css, "--chrome-bg");
    const overBlack = composite(lightDock.rgb, lightDock.alpha, BLACK);
    assert.ok(ratio(hex("#475b74"), overBlack) >= 4.5, "secondary over black");
    assert.ok(ratio(hex("#0a4f5e"), overBlack) >= 4.5, "brand-text over black");

    const darkDock = rgbaToken(css, "--chrome-bg", "dark");
    const overWhite = composite(darkDock.rgb, darkDock.alpha, WHITE);
    assert.ok(ratio(hex("#b4c2d4"), overWhite) >= 4.5, "secondary over white");
    assert.ok(ratio(hex("#5ec8d8"), overWhite) >= 4.5, "brand-text over white");
  });

  it("sheet muted text ≥4.5:1 over the extreme backdrop, both modes", () => {
    const lightSheet = rgbaToken(css, "--glass-bg-sheet");
    assert.ok(
      ratio(hex("#55687f"), composite(lightSheet.rgb, lightSheet.alpha, BLACK)) >= 4.5,
    );
    const darkSheet = rgbaToken(css, "--glass-bg-sheet", "dark");
    assert.ok(
      ratio(hex("#7f91a8"), composite(darkSheet.rgb, darkSheet.alpha, WHITE)) >= 4.5,
    );
  });

  it("header muted text ≥4.5:1 over the extreme backdrop, both modes", () => {
    const lightBar = rgbaToken(css, "--chrome-bg");
    assert.ok(
      ratio(hex("#55687f"), composite(lightBar.rgb, lightBar.alpha, BLACK)) >= 4.5,
    );
    const darkBar = rgbaToken(css, "--chrome-bg", "dark");
    assert.ok(
      ratio(hex("#7f91a8"), composite(darkBar.rgb, darkBar.alpha, WHITE)) >= 4.5,
    );
  });

  it("selected pill: brand-text on brand-soft ≥4.5:1, both modes", () => {
    const soft = rgbaToken(css, "--brand-soft");
    const overCanvas = composite(soft.rgb, soft.alpha, hex("#edf2f8"));
    assert.ok(ratio(hex("#0a4f5e"), overCanvas) >= 4.5);
    const darkSoft = rgbaToken(css, "--brand-soft", "dark");
    const overCard = composite(darkSoft.rgb, darkSoft.alpha, hex("#15202e"));
    assert.ok(ratio(hex("#5ec8d8"), overCard) >= 4.5);
  });
});

describe("tint restraint: one tinted primary CTA per screen (#72)", () => {
  it("vault screen keeps blue only on the dock orb / sidebar add", () => {
    const filterBar = read("../../components/vault/VaultFilterBar.tsx");
    assert.doesNotMatch(filterBar, /liquid-brand-btn/);
    assert.match(filterBar, /pill-active/);
    const empty = read("../../components/vault/VaultEmptyState.tsx");
    assert.doesNotMatch(empty, /liquid-brand-btn/);
    const dock = read("../../components/vault/VaultBottomDock.tsx");
    assert.equal(dock.match(/liquid-brand-btn/g)?.length, 1);
  });

  it("decorative icon tiles and secondary submits are demoted", () => {
    for (const path of [
      "../../components/forms/SmartScanAttachmentPicker.tsx",
      "../../components/PushNotificationsCard.tsx",
    ]) {
      assert.doesNotMatch(read(path), /liquid-brand-btn/, path);
    }
    const family = read("../../components/FamilyMembersModal.tsx");
    assert.equal(family.match(/liquid-brand-btn/g)?.length, 1);
  });
});

describe("Chromium-only refraction gate (#72)", () => {
  it("accepts Chromium engines via client hints", () => {
    assert.equal(
      isChromiumEngine({
        userAgent: "Mozilla/5.0 Chrome/140.0 Safari/537.36",
        vendor: "Google Inc.",
        brands: [{ brand: "Chromium" }, { brand: "Google Chrome" }],
      }),
      true,
    );
    assert.equal(
      isChromiumEngine({
        userAgent: "Mozilla/5.0 Chrome/140.0 Safari/537.36 Edg/140.0",
        vendor: "Google Inc.",
        brands: [{ brand: "Chromium" }, { brand: "Microsoft Edge" }],
      }),
      true,
    );
  });

  it("rejects WebKit (incl. Chrome for iOS) and Firefox", () => {
    assert.equal(
      isChromiumEngine({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1",
        vendor: "Apple Computer, Inc.",
      }),
      false,
    );
    assert.equal(
      isChromiumEngine({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/140.0 Mobile/15E148 Safari/604.1",
        vendor: "Google Inc.",
      }),
      false,
    );
    assert.equal(
      isChromiumEngine({
        userAgent: "Mozilla/5.0 Firefox/140.0",
        vendor: "",
      }),
      false,
    );
  });

  it("CSS selector can only match behind the engine-set attribute", () => {
    assert.match(
      css,
      /html\[data-glass-refraction="on"\] nav \.liquid-dock \{\s*backdrop-filter: url\("#glass-dock-refraction"\)/,
    );
    // Reduced transparency / forced colors override it back to solid.
    assert.match(
      css,
      /@media \(prefers-reduced-transparency: reduce\), \(forced-colors: active\) \{[\s\S]*?html\[data-glass-refraction="on"\] nav \.liquid-dock \{\s*backdrop-filter: none;/,
    );
  });

  it("displacement map: neutral centre, lensed rim", () => {
    const w = 360;
    const h = 72;
    const px = buildDisplacementPixels(w, h, h / 2, 16);
    const at = (x: number, y: number) => {
      const i = (y * w + x) * 4;
      return [px[i], px[i + 1], px[i + 3]];
    };
    assert.deepEqual(at(w / 2, h / 2), [128, 128, 255]);
    // Top rim pushes the backdrop sample up (G < 128), bottom rim down.
    assert.ok(at(w / 2, 1)[1] < 100, `top rim G=${at(w / 2, 1)[1]}`);
    assert.ok(at(w / 2, h - 2)[1] > 156, `bottom rim G=${at(w / 2, h - 2)[1]}`);
    // Left rim pushes left (R < 128) at mid-height.
    assert.ok(at(1, h / 2)[0] < 100, `left rim R=${at(1, h / 2)[0]}`);
  });
});
