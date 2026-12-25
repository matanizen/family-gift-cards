import { deflateSync, inflateSync } from "node:zlib";
import {
  DARK_CANVAS_COLOR,
  LIGHT_CANVAS_COLOR,
} from "@/lib/manifest-colors";
import type { SplashMode } from "@/lib/splash-sizes";

export {
  parseSplashFile,
  splashFileName,
  splashStartupImages,
  SPLASH_SIZES,
  type SplashMode,
  type SplashSize,
} from "@/lib/splash-sizes";

/**
 * iOS splash screens (issue #75), generated at request time by
 * src/app/splash/[file]/route.ts instead of committed as binary PNGs:
 * the splash is exactly the launch canvas color (light/dark, matching
 * the manifest background and the first painted frame, so cold launch
 * has no flash) with the app icon centered as a rounded square.
 *
 * PNG encode/decode is implemented here (8-bit RGB/RGBA, no
 * interlace) to avoid a new dependency for one image. The icon source
 * is the existing public/icons/icon-512.png.
 */

/* ------------------------------------------------------------------ */
/* Minimal PNG codec (8-bit, color types 2=RGB / 6=RGBA, no interlace) */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA, row-major. */
  data: Buffer;
}

export function decodePng(png: Buffer): RgbaImage {
  if (png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error("not a PNG");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  let bitDepth = 8;
  let interlace = 0;
  const idat: Buffer[] = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("ascii", offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") {
      idat.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (bitDepth !== 8 || interlace !== 0 || ![2, 6].includes(colorType)) {
    throw new Error(
      `unsupported PNG: depth=${bitDepth} type=${colorType} interlace=${interlace}`,
    );
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 4);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const row = raw.subarray(pos, pos + stride);
    pos += stride;
    const prev = y > 0 ? out.subarray((y - 1) * width * 4, y * width * 4) : null;
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < channels; c++) {
        const i = x * channels + c;
        const left = x > 0 ? row[i - channels] : 0;
        const up = prev ? prev[x * 4 + c] : 0;
        const upLeft = prev && x > 0 ? prev[(x - 1) * 4 + c] : 0;
        let value = row[i];
        if (filter === 1) value = (value + left) & 0xff;
        else if (filter === 2) value = (value + up) & 0xff;
        else if (filter === 3) value = (value + ((left + up) >> 1)) & 0xff;
        else if (filter === 4) {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
          value = (value + predictor) & 0xff;
        } else if (filter !== 0) {
          throw new Error(`unsupported PNG filter ${filter}`);
        }
        // Write back into row so `left` reads reconstructed bytes.
        row[i] = value;
        out[(y * width + x) * 4 + c] = value;
      }
      if (channels === 3) out[(y * width + x) * 4 + 3] = 255;
    }
  }
  return { width, height, data: out };
}

export function encodePng(image: RgbaImage): Buffer {
  const { width, height, data } = image;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none (solid bg compresses well)
    data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function hexToRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

/**
 * Render one splash: canvas-color background (exact manifest/first
 * frame color) + app icon centered, scaled to 28% of the short edge,
 * corners rounded like the Home Screen icon mask.
 */
export function renderSplash(
  width: number,
  height: number,
  mode: SplashMode,
  icon: RgbaImage,
): Buffer {
  const [r, g, b] = hexToRgb(
    mode === "dark" ? DARK_CANVAS_COLOR : LIGHT_CANVAS_COLOR,
  );
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  const size = Math.round(Math.min(width, height) * 0.28);
  const x0 = Math.round((width - size) / 2);
  const y0 = Math.round((height - size) / 2);
  const radius = size * 0.225;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Rounded-corner mask with 1px anti-aliasing band.
      const cx = Math.min(x, size - 1 - x);
      const cy = Math.min(y, size - 1 - y);
      let alpha = 1;
      if (cx < radius && cy < radius) {
        const dist = Math.hypot(radius - cx, radius - cy);
        alpha = Math.max(0, Math.min(1, radius - dist + 0.5));
      }
      if (alpha === 0) continue;
      const sx = Math.floor((x / size) * icon.width);
      const sy = Math.floor((y / size) * icon.height);
      const si = (sy * icon.width + sx) * 4;
      const di = ((y0 + y) * width + (x0 + x)) * 4;
      for (let c = 0; c < 3; c++) {
        data[di + c] = Math.round(
          icon.data[si + c] * alpha + data[di + c] * (1 - alpha),
        );
      }
    }
  }
  return encodePng({ width, height, data });
}
