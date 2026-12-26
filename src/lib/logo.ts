import { encodePng, type RgbaImage } from "@/lib/splash";

/**
 * V-monogram logo, rendered in code instead of committed as binary
 * PNGs — the GitHub connector used to ship this repo cannot transport
 * binary files (they land as base64 text), and rendering keeps every
 * icon size pixel-consistent. LOGO_COLORS below is the single source
 * for the mark's colors in code (OpenGraph imports it; the static
 * src/app/icon.svg favicon mirrors these values by hand — keep in sync).
 * The old public/icons/logo.svg duplicate was removed: nothing
 * referenced it.
 *
 * Geometry on a 1024 grid: navy diagonal gradient, white + sky-blue
 * V strokes (width 104, round caps, vertex at 512,748), gold slot
 * bar across. Full-bleed square; the OS applies its own mask.
 */

type Rgb = [number, number, number];

export const LOGO_COLORS = {
  navyFrom: "#0d2f66",
  navyTo: "#071a3d",
  white: "#ffffff",
  sky: "#5eb1f5",
  gold: "#d9a94f",
} as const;

function hexRgb(hex: string): Rgb {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

const BG_FROM = hexRgb(LOGO_COLORS.navyFrom);
const BG_TO = hexRgb(LOGO_COLORS.navyTo);
const WHITE = hexRgb(LOGO_COLORS.white);
const SKY = hexRgb(LOGO_COLORS.sky);
const GOLD = hexRgb(LOGO_COLORS.gold);

function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(
    0,
    Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)),
  );
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function sample(x: number, y: number): Rgb {
  // Gold slot bar: rounded rect x 348..676, y 396..442, r 23.
  const barDx = Math.max(348 + 23 - x, 0, x - (676 - 23));
  const barDy = Math.max(396 + 23 - y, 0, y - (442 - 23));
  if (Math.hypot(barDx, barDy) <= 23 && x >= 348 && x <= 676) return GOLD;
  if (distToSegment(x, y, 292, 272, 512, 748) <= 52) return WHITE;
  if (distToSegment(x, y, 732, 272, 512, 748) <= 52) return SKY;
  const t = (x + y) / 2048;
  return [
    BG_FROM[0] + (BG_TO[0] - BG_FROM[0]) * t,
    BG_FROM[1] + (BG_TO[1] - BG_FROM[1]) * t,
    BG_FROM[2] + (BG_TO[2] - BG_FROM[2]) * t,
  ];
}

const cache = new Map<number, RgbaImage>();

export function renderLogo(size: number): RgbaImage {
  const cached = cache.get(size);
  if (cached) return cached;
  const SS = 4; // supersampling for anti-aliased edges
  const data = Buffer.alloc(size * size * 4);
  const scale = 1024 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = sample(
            (x + (sx + 0.5) / SS) * scale,
            (y + (sy + 0.5) / SS) * scale,
          );
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const i = (y * size + x) * 4;
      data[i] = Math.round(r / (SS * SS));
      data[i + 1] = Math.round(g / (SS * SS));
      data[i + 2] = Math.round(b / (SS * SS));
      data[i + 3] = 255;
    }
  }
  const image = { width: size, height: size, data };
  cache.set(size, image);
  return image;
}

export function logoPng(size: number): Buffer {
  return encodePng(renderLogo(size));
}

export function logoResponse(size: number): Response {
  return new Response(new Uint8Array(logoPng(size)), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400",
    },
  });
}
