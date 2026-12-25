/**
 * Chromium-only Liquid Glass refraction for the floating dock (issue #72).
 *
 * `backdrop-filter: url(#svg)` displacement is a Chromium engine feature:
 * WebKit (every iPhone browser, incl. Chrome for iOS) never renders it, and
 * Firefox passes `@supports` for it without rendering — so the gate is the
 * engine identity, never `@supports` alone. When the gate is closed nothing
 * is rendered and no CSS selector matches, i.e. zero effect on iOS.
 */

export interface EngineHints {
  userAgent: string;
  /** `navigator.vendor` — "Google Inc." on Chromium, "Apple Computer, Inc." on WebKit. */
  vendor?: string;
  /** `navigator.userAgentData.brands` (Chromium only; absent on WebKit/Firefox). */
  brands?: ReadonlyArray<{ brand: string }>;
}

const CHROMIUM_BRAND =
  /^(Chromium|Google Chrome|Microsoft Edge|Opera|Brave|Arc|Vivaldi|Samsung Internet)$/;

/** iOS browsers are all WebKit regardless of the brand in the name. */
const IOS_WEBKIT_UA = /\b(CriOS|FxiOS|EdgiOS|OPiOS|OPT)\//;

export function isChromiumEngine({ userAgent, vendor, brands }: EngineHints): boolean {
  if (IOS_WEBKIT_UA.test(userAgent)) return false;
  if (brands && brands.length > 0) {
    return brands.some(({ brand }) => CHROMIUM_BRAND.test(brand));
  }
  // No client hints: Chromium desktop/Android still reports the Google
  // vendor and a Chrome/ token; Safari reports Apple, Firefox neither.
  return vendor === "Google Inc." && /\bChrome\/\d/.test(userAgent);
}

/**
 * Edge-only displacement map for a rounded-rect capsule, encoded as RGBA
 * pixels for an SVG `feDisplacementMap` (R = x shift, G = y shift,
 * 128 = neutral). The centre stays neutral so dock labels sit on an
 * undistorted backdrop; only the rim band lenses, like real glass.
 * Pure math — the canvas glue lives in DockRefraction.
 */
export function buildDisplacementPixels(
  width: number,
  height: number,
  radius: number,
  edgeBand: number,
): Uint8ClampedArray<ArrayBuffer> {
  const pixels = new Uint8ClampedArray(new ArrayBuffer(width * height * 4));
  const halfW = width / 2;
  const halfH = height / 2;
  const r = Math.min(radius, halfW, halfH);

  // Signed distance to the rounded-rect edge (negative inside).
  const sdf = (x: number, y: number): number => {
    const qx = Math.abs(x - halfW) - (halfW - r);
    const qy = Math.abs(y - halfH) - (halfH - r);
    const ax = Math.max(qx, 0);
    const ay = Math.max(qy, 0);
    return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const depth = -sdf(x + 0.5, y + 0.5); // px inside the edge
      let nx = 0;
      let ny = 0;
      if (depth > 0 && depth < edgeBand) {
        // Outward normal from the SDF gradient (finite difference).
        const gx = sdf(x + 1.5, y + 0.5) - sdf(x - 0.5, y + 0.5);
        const gy = sdf(x + 0.5, y + 1.5) - sdf(x + 0.5, y - 0.5);
        const len = Math.hypot(gx, gy) || 1;
        // Peak at the very rim, easing to zero at the inner band edge.
        const strength = Math.cos((depth / edgeBand) * (Math.PI / 2)) ** 1.5;
        nx = (gx / len) * strength;
        ny = (gy / len) * strength;
      }
      pixels[i] = Math.round(128 + nx * 127);
      pixels[i + 1] = Math.round(128 + ny * 127);
      pixels[i + 2] = 128;
      pixels[i + 3] = 255;
    }
  }
  return pixels;
}
