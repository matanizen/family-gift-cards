import { renderLogo } from "@/lib/logo";
import { parseSplashFile, renderSplash } from "@/lib/splash";

/**
 * iOS splash screens (issue #75): /splash/<w>x<h>-<light|dark>.png
 * generated from the app icon + launch canvas color. Whitelisted
 * sizes only (see SPLASH_SIZES); immutable caching — the URL fully
 * determines the bytes.
 */


export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  const parsed = parseSplashFile(file);
  if (!parsed) {
    return new Response("Not found", { status: 404 });
  }
  const icon = renderLogo(512);
  const png = renderSplash(parsed.width, parsed.height, parsed.mode, icon);
  return new Response(new Uint8Array(png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
