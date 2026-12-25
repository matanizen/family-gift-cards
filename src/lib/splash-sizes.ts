/**
 * iOS splash sizes + startup-image metadata (issue #75). Kept free of
 * node:zlib so the root layout can import the metadata list; the PNG
 * rendering lives in src/lib/splash.ts.
 */

export interface SplashSize {
  /** CSS device-width/height in portrait. */
  cssWidth: number;
  cssHeight: number;
  ratio: number;
}

/** iPhone sizes in the wild, SE through 16 Pro Max. */
export const SPLASH_SIZES: SplashSize[] = [
  { cssWidth: 320, cssHeight: 568, ratio: 2 },
  { cssWidth: 375, cssHeight: 667, ratio: 2 },
  { cssWidth: 414, cssHeight: 736, ratio: 3 },
  { cssWidth: 375, cssHeight: 812, ratio: 3 },
  { cssWidth: 414, cssHeight: 896, ratio: 2 },
  { cssWidth: 414, cssHeight: 896, ratio: 3 },
  { cssWidth: 390, cssHeight: 844, ratio: 3 },
  { cssWidth: 428, cssHeight: 926, ratio: 3 },
  { cssWidth: 393, cssHeight: 852, ratio: 3 },
  { cssWidth: 430, cssHeight: 932, ratio: 3 },
  { cssWidth: 402, cssHeight: 874, ratio: 3 },
  { cssWidth: 440, cssHeight: 956, ratio: 3 },
];

export type SplashMode = "light" | "dark";

export function splashFileName(
  size: SplashSize,
  mode: SplashMode,
  landscape = false,
): string {
  const w = (landscape ? size.cssHeight : size.cssWidth) * size.ratio;
  const h = (landscape ? size.cssWidth : size.cssHeight) * size.ratio;
  return `${w}x${h}-${mode}.png`;
}

/** apple-touch-startup-image entries for Next metadata (both modes,
 * both orientations; iOS picks the one matching device + scheme). */
export function splashStartupImages(): { url: string; media: string }[] {
  const images: { url: string; media: string }[] = [];
  for (const size of SPLASH_SIZES) {
    for (const landscape of [false, true]) {
      for (const mode of ["light", "dark"] as const) {
        images.push({
          url: `/splash/${splashFileName(size, mode, landscape)}`,
          media:
            `(device-width: ${size.cssWidth}px) and ` +
            `(device-height: ${size.cssHeight}px) and ` +
            `(-webkit-device-pixel-ratio: ${size.ratio}) and ` +
            `(orientation: ${landscape ? "landscape" : "portrait"}) and ` +
            `(prefers-color-scheme: ${mode})`,
        });
      }
    }
  }
  return images;
}

const VALID_FILES = new Set(
  SPLASH_SIZES.flatMap((size) =>
    [false, true].flatMap((landscape) =>
      (["light", "dark"] as const).map((mode) =>
        splashFileName(size, mode, landscape),
      ),
    ),
  ),
);

export function parseSplashFile(
  file: string,
): { width: number; height: number; mode: SplashMode } | null {
  if (!VALID_FILES.has(file)) return null;
  const match = file.match(/^(\d+)x(\d+)-(light|dark)\.png$/);
  if (!match) return null;
  return {
    width: Number(match[1]),
    height: Number(match[2]),
    mode: match[3] as SplashMode,
  };
}

