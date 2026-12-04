import type { MetadataRoute } from "next";

/**
 * Web App Manifest (served automatically by Next.js at /manifest.webmanifest).
 * This tells iOS Safari and Android/Desktop browsers how the site behaves when
 * saved to the Home Screen as a Progressive Web App (PWA).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "הכספת המשפחתית",
    short_name: "הכספת",
    description:
      "מרכז משפחתי מאובטח לשוברי מתנה, זיכויים ומסמכים חשובים — נגיש מכל מכשיר.",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    dir: "rtl",
    lang: "he",
    background_color: "#F7F6F2",
    theme_color: "#0F4C4C",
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
        purpose: "maskable",
      },
    ],
  };
}
