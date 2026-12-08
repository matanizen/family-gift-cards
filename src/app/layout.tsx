import type { Metadata, Viewport } from "next";
import { Geist_Mono, Heebo } from "next/font/google";
import "./globals.css";

/**
 * next/font downloads Google Fonts at build time and self-hosts them with zero
 * layout shift (CLS). Including both "hebrew" and "latin" subsets ensures crisp
 * rendering for Hebrew UI labels alongside English brand names and voucher codes.
 */
const heebo = Heebo({
  variable: "--font-heebo",
  subsets: ["hebrew", "latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "הכספת המשפחתית",
    template: "%s | הכספת המשפחתית",
  },
  description:
    "מרכז משפחתי מאובטח לשוברי מתנה, זיכויים ומסמכים חשובים במקום אחד.",
  applicationName: "הכספת המשפחתית",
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

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="he"
      dir="rtl"
      suppressHydrationWarning
      className={`${heebo.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full bg-canvas text-ink selection:bg-brand-soft selection:text-brand">
        {children}
      </body>
    </html>
  );
}
