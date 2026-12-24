import type { Metadata, Viewport } from "next";
import { Geist_Mono, Heebo, Rubik } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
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
    statusBarStyle: "default",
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
    { media: "(prefers-color-scheme: light)", color: "#edf2f8" },
    { media: "(prefers-color-scheme: dark)", color: "#0a1018" },
  ],
};

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("family-vault-theme");if(t==="dark"||t==="light"){document.documentElement.dataset.theme=t;}}catch(e){}})();`;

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
