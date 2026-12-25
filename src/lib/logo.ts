import { encodePng, type RgbaImage } from "@/lib/splash";

/**
 * V-monogram logo, rendered in code from the same geometry as
 * public/icons/logo.svg (the design source of truth) instead of
 * committed as binary PNGs — the GitHub connector used to ship this
 * repo cannot transport binary files (they land as base64 text), and
 * rendering keeps every icon size pixel-consistent with the SVG.
 *
 * Geometry on a 1024 grid: navy diagonal gradient, white + sky-blue
 * V strokes (width 104, round caps, vertex at 512,748), gold slot
 * bar across. Full-bleed square; the OS applies its own mask.
 */

type Rgb = [number, number, number];

const BG_FROM: Rgb = [0x0d, 0x2f, 0x66];
const BG_TO: Rgb = [0x07, 0x1a, 0x3d];
const WHITE: Rgb = [0xff, 0xff, 0xff];
const SKY: Rgb = [0x5e, 0xb1, 0xf5];
const GOLD: Rgb = [0xd9, 0xa9, 0x4f];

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
