import type { MetadataRoute } from "next";
import { cookies, headers } from "next/headers";
import {
  resolveManifestColors,
  THEME_COOKIE_NAME,
} from "@/lib/manifest-colors";

/**
 * Web App Manifest (served automatically by Next.js at /manifest.webmanifest).
 * This tells iOS Safari and Android/Desktop browsers how the site behaves when
 * saved to the Home Screen as a Progressive Web App (PWA).
 *
 * background_color/theme_color resolve per request (issue #69): manual
 * theme cookie first, then the prefers-color-scheme client hint, so a
 * dark-mode launch splash is dark instead of flashing light. The service
 * worker deliberately does not cache this response (see public/sw.js).
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const colors = resolveManifestColors(
    cookieStore.get(THEME_COOKIE_NAME)?.value,
    headerStore.get("sec-ch-prefers-color-scheme"),
  );
  return {
    name: "הכספת המשפחתית",
    short_name: "הכספת",
    description:
      "מרכז משפחתי מאובטח לשוברי מתנה, זיכויים ומסמכים חשובים — נגיש מכל מכשיר.",
    start_url: "/",
    display: "standalone",
    orientation: "any",
    dir: "rtl",
    lang: "he",
    background_color: colors.background_color,
    theme_color: colors.theme_color,
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        // Glyph verified inside the maskable safe zone (issue #75:
        // max glyph distance ~149px vs 204.8px safe radius).
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
