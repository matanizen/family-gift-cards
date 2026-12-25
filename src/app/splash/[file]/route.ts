import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  decodePng,
  parseSplashFile,
  renderSplash,
  type RgbaImage,
} from "@/lib/splash";

/**
 * iOS splash screens (issue #75): /splash/<w>x<h>-<light|dark>.png
 * generated from the app icon + launch canvas color. Whitelisted
 * sizes only (see SPLASH_SIZES); immutable caching — the URL fully
 * determines the bytes.
 */

let iconCache: Promise<RgbaImage> | null = null;

function loadIcon(): Promise<RgbaImage> {
  iconCache ??= readFile(
    join(process.cwd(), "public", "icons", "icon-512.png"),
  ).then(decodePng);
  return iconCache;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  const parsed = parseSplashFile(file);
  if (!parsed) {
    return new Response("Not found", { status: 404 });
  }
  const icon = await loadIcon();
  const png = renderSplash(parsed.width, parsed.height, parsed.mode, icon);
  return new Response(new Uint8Array(png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
