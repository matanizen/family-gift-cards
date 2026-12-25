import type { Metadata, Viewport } from "next";
import { Geist_Mono, Heebo, Rubik } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import {
  DARK_CANVAS_COLOR,
  LIGHT_CANVAS_COLOR,
} from "@/lib/manifest-colors";
import { splashStartupImages } from "@/lib/splash-sizes";
import "./globals.css";

/**
 * next/font downloads Google Fonts at build time and self-hosts them with zero
 * layout shift (CLS). Including both "hebrew" and "latin" subsets ensures crisp
 * rendering for Hebrew UI labels alongside English brand names and voucher codes.
 */
// Variable font (issue #67): omitting `weight` loads one variable file per
// subset (wght 100–900) instead of 4 static weights × 2 subsets. Measured
// woff2 on the wire: 8 files / ~168.6 KB before → 2 files / ~42.1 KB.
const heebo = Heebo({
  variable: "--font-heebo",
  subsets: ["hebrew", "latin"],
  display: "swap",
});

// Heebo has no `tnum` OpenType feature, so `tabular-nums` on amounts was a
// silent no-op. Rubik variable has true tabular figures: every digit
// advances exactly 600/1000 em under `tnum` (verified in the font file and
// measured in-browser: all digits 13.0px at 20px/700). Preloaded latin
// subset ~35.3 KB (+ ~9.4 KB hebrew subset fetched when ₪/Hebrew appears
// inside a numeric string) — more than offset by the Heebo variable saving
// above (net ≈ −82 KB, −49%, when all weights/subsets are in play).
const rubik = Rubik({
  variable: "--font-rubik",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

const SITE_URL =
  process.env.NEXT_PUBLIC_APP_URL || "https://family-gift-cards.vercel.app";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "הכספת המשפחתית",
    template: "%s | הכספת המשפחתית",
  },
  description:
    "מרכז משפחתי מאובטח לשוברי מתנה, זיכויים ומסמכים חשובים במקום אחד.",
  applicationName: "הכספת המשפחתית",
  openGraph: {
    type: "website",
    locale: "he_IL",
    siteName: "הכספת המשפחתית",
    title: "הכספת המשפחתית — שוברי מתנה, זיכויים ומסמכים במקום אחד",
    description:
      "כספת פרטית, מוצפנת ומשותפת למשפחה — סריקה חכמה, ברקודים לקופה גם בלי אינטרנט ותזכורות תפוגה.",
  },
  twitter: {
    card: "summary_large_image",
    title: "הכספת המשפחתית",
    description:
      "מרכז משפחתי מאובטח לשוברי מתנה, זיכויים ומסמכים חשובים במקום אחד.",
  },
  // Apple-specific PWA metadata so iOS Safari launches in full-screen standalone mode
  appleWebApp: {
    capable: true,
    title: "הכספת",
    // Translucent: the glass header chrome extends under the status
    // bar (safe-area padding keeps controls clear). Splash images
    // match the launch canvas color in both modes — no flash (#75).
    statusBarStyle: "black-translucent",
    startupImage: splashStartupImages(),
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // viewportFit: "cover" lets content extend behind the iPhone notch & home bar
  // while our safe-area classes pad interactive controls cleanly inside.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: LIGHT_CANVAS_COLOR },
    { media: "(prefers-color-scheme: dark)", color: DARK_CANVAS_COLOR },
  ],
};

// Runs before first paint: pins a manual theme choice on <html> (drives
// every light-dark() token + dark: utility), mirrors it into the cookie
// the manifest route reads for launch colors, and overrides the
// media-scoped theme-color metas so the status bar matches the manual
// choice instead of the OS scheme (issue #69). System choice leaves the
// metas to their media queries.
const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("family-vault-theme");var pref=(t==="dark"||t==="light")?t:"system";document.cookie="family-vault-theme="+pref+"; path=/; max-age=31536000; samesite=lax"+(location.protocol==="https:"?"; secure":"");if(pref!=="system"){document.documentElement.dataset.theme=pref;var c=pref==="dark"?"${DARK_CANVAS_COLOR}":"${LIGHT_CANVAS_COLOR}";var metas=document.querySelectorAll('meta[name="theme-color"]');for(var i=0;i<metas.length;i++){metas[i].content=c;}}}catch(e){}})();`;

const IS_VERCEL_DEPLOYMENT = process.env.VERCEL === "1";

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="he"
      dir="rtl"
      suppressHydrationWarning
      className={`${heebo.variable} ${rubik.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full bg-canvas text-ink selection:bg-brand-soft selection:text-brand-text">
        {/* Skip link (issue #74): first focusable element, visible only
            on keyboard focus, jumps past the glass header/dock chrome
            to the screen's <main id="main-content">. */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[90] focus:rounded-full focus:bg-card-solid focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-brand-text focus:shadow-overlay"
        >
          דלג לתוכן
        </a>
        {children}
        {IS_VERCEL_DEPLOYMENT && (
          <>
            <Analytics />
            <SpeedInsights />
          </>
        )}
      </body>
    </html>
  );
}
