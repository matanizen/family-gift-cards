import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { renderLogo } from "@/lib/logo";
import {
  DARK_CANVAS_COLOR,
  LIGHT_CANVAS_COLOR,
} from "@/lib/manifest-colors";
import {
  decodePng,
  encodePng,
  parseSplashFile,
  renderSplash,
  splashStartupImages,
  SPLASH_SIZES,
} from "@/lib/splash";

/**
 * PWA polish (issue #75): splash screens match the launch canvas in
 * both modes (no flash), translucent status bar, inline safe areas,
 * maskable icon glyph inside the safe zone. The in-browser half
 * (served PNG bytes, head links, landscape layout) is in
 * e2e/ui-pwa-polish.spec.ts.
 */

const srcDir = new URL("../../", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(srcDir, rel), "utf8");
const iconPng = encodePng(renderLogo(512));

function pixel(image: ReturnType<typeof decodePng>, x: number, y: number) {
  const i = (y * image.width + x) * 4;
  return [image.data[i], image.data[i + 1], image.data[i + 2]];
}

function hexRgb(hex: string) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

describe("pwa splash (#75)", () => {
  it("PNG codec round-trips and decodes the real app icon", () => {
    const icon = decodePng(iconPng);
    assert.equal(icon.width, 512);
    assert.equal(icon.height, 512);
    const roundTrip = decodePng(encodePng(icon));
    assert.deepEqual(
      pixel(roundTrip, 256, 256),
      pixel(icon, 256, 256),
    );
    assert.deepEqual(pixel(roundTrip, 0, 0), pixel(icon, 0, 0));
  });

  it("splash background is exactly the launch canvas, both modes", () => {
    const icon = decodePng(iconPng);
    for (const [mode, color] of [
      ["light", LIGHT_CANVAS_COLOR],
      ["dark", DARK_CANVAS_COLOR],
    ] as const) {
      const splash = decodePng(renderSplash(390, 844, mode, icon));
      assert.equal(splash.width, 390);
      assert.equal(splash.height, 844);
      assert.deepEqual(pixel(splash, 0, 0), hexRgb(color));
      assert.deepEqual(pixel(splash, 389, 843), hexRgb(color));
      // Icon is centered: center pixel is icon artwork, not canvas.
      assert.notDeepEqual(pixel(splash, 195, 422), hexRgb(color));
    }
  });

  it("startup images cover every size × orientation × mode", () => {
    const images = splashStartupImages();
    assert.equal(images.length, SPLASH_SIZES.length * 4);
    for (const { url, media } of images) {
      assert.match(url, /^\/splash\/\d+x\d+-(light|dark)\.png$/);
      assert.match(media, /device-width/);
      assert.match(media, /prefers-color-scheme/);
      // Every advertised URL is servable by the route whitelist.
      assert.ok(parseSplashFile(url.split("/").pop()!), url);
    }
    assert.equal(parseSplashFile("9999x9999-light.png"), null);
    assert.equal(parseSplashFile("../icon-512.png"), null);
  });

  it("maskable icon glyph sits inside the safe zone", () => {
    // Safe zone = circle with diameter 80% of the icon. The V glyph
    // (bright white/blue/gold pixels on navy) must stay inside it;
    // measured max distance from center is ~163px vs 204.8px radius.
    const icon = decodePng(iconPng);
    let maxDist = 0;
    for (let y = 0; y < 512; y++) {
      for (let x = 0; x < 512; x++) {
        const [r, g, b] = pixel(icon, x, y);
        if (r > 150 || g > 150 || b > 200) {
          maxDist = Math.max(maxDist, Math.hypot(x - 256, y - 256));
        }
      }
    }
    assert.ok(maxDist > 100, "glyph not found — threshold broken");
    assert.ok(
      maxDist <= 0.4 * 512,
      `glyph reaches ${maxDist.toFixed(1)}px, safe radius is 204.8px`,
    );
    assert.match(read("app/manifest.ts"), /purpose: "maskable"/);
  });

  it("translucent status bar + inline safe areas wired", () => {
    const layout = read("app/layout.tsx");
    assert.match(layout, /statusBarStyle: "black-translucent"/);
    assert.match(layout, /startupImage: splashStartupImages\(\)/);
    const css = read("app/globals.css");
    for (const cls of [".safe-inline-4", ".main-safe-inline", ".header-safe-inline"]) {
      const rule = css.match(
        new RegExp(`\\${cls} \\{([^}]+)\\}`),
      );
      assert.ok(rule, `${cls} missing`);
      assert.match(rule[1], /env\(safe-area-inset-left/);
      assert.match(rule[1], /env\(safe-area-inset-right/);
    }
    assert.match(css, /\.sheet-popup \{\s*padding-left: env\(safe-area-inset-left/);
    for (const file of [
      "components/VaultWorkspace.tsx",
      "components/vault/VaultHeader.tsx",
      "components/vault/VaultBottomDock.tsx",
      "components/ui/PageShell.tsx",
    ]) {
      assert.match(read(file), /safe-inline/, file);
    }
  });
});
