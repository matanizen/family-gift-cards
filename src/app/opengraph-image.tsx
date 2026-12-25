import { ImageResponse } from "next/og";

export const alt = "הכספת המשפחתית — שוברי מתנה, זיכויים ומסמכים במקום אחד";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

/**
 * Generates a static 1200x630 OpenGraph preview card for WhatsApp, iMessage,
 * and social sharing links (zero external font/network fetches so offline & CI
 * builds always succeed deterministically).
 */
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          background:
            "linear-gradient(135deg, #0057c8 0%, #007aff 48%, #0ea5e9 100%)",
          color: "#ffffff",
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        {/* Top Badge */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "16px",
          }}
        >
          <div
            style={{
              width: "68px",
              height: "68px",
              borderRadius: "20px",
              background: "rgba(255,255,255,0.18)",
              border: "2px solid rgba(255,255,255,0.35)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg
              width="36"
              height="36"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#ffffff"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 4l8 16" stroke="#ffffff" />
              <path d="M20 4l-8 16" stroke="#5eb1f5" />
              <path d="M7.5 9.5h9" stroke="#d9a94f" />
            </svg>
          </div>
          <div
            style={{
              fontSize: "24px",
              fontWeight: 700,
              letterSpacing: "0.02em",
              color: "rgba(255,255,255,0.92)",
            }}
          >
            PRIVATE FAMILY VAULT PWA
          </div>
        </div>

        {/* Center Hero Copy */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "18px",
          }}
        >
          <div
            style={{
              fontSize: "76px",
              fontWeight: 800,
              lineHeight: 1.05,
              letterSpacing: "-0.02em",
            }}
          >
            Family Vault
          </div>
          <div
            style={{
              fontSize: "34px",
              fontWeight: 500,
              color: "rgba(255,255,255,0.9)",
              maxWidth: "920px",
              lineHeight: 1.3,
            }}
          >
            Gift cards, store credits, barcodes &amp; important documents —
            encrypted and shared privately with your family.
          </div>
        </div>

        {/* Bottom Feature Pills */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "16px",
          }}
        >
          {[
            "AES-256 + Opt-In E2EE",
            "Offline Checkout Barcodes",
            "AI Smart Scan",
            "iPhone PWA",
          ].map((label) => (
            <div
              key={label}
              style={{
                padding: "12px 24px",
                borderRadius: "999px",
                background: "rgba(255,255,255,0.16)",
                border: "1.5px solid rgba(255,255,255,0.3)",
                fontSize: "21px",
                fontWeight: 600,
              }}
            >
              {label}
            </div>
          ))}
        </div>
      </div>
    ),
    { ...size }
  );
}
