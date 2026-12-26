import { ImageResponse } from "next/og";
import { LOGO_COLORS } from "@/lib/logo";

export const alt = "הכספת המשפחתית — שוברי מתנה, זיכויים ומסמכים";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

/**
 * 1200x630 OpenGraph preview card for WhatsApp, iMessage, and social
 * sharing links. Hebrew copy only, no feature pills; the V monogram
 * matches the app icon.
 *
 * Satori (next/og) has no bidirectional text support and lays Hebrew out
 * left-to-right, which renders it reversed. Each line is therefore
 * reversed character-by-character here so it reads correctly in the
 * image; lines are split manually because wrapping a reversed string
 * would scramble line order. Verified by rendering the built PNG.
 */
function rtlLine(line: string): string {
  return [...line].reverse().join("");
}
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "flex-end",
          padding: "64px 72px",
          background:
            `linear-gradient(135deg, ${LOGO_COLORS.navyFrom} 0%, #0c5a68 52%, #0f6b7a 100%)`,
          color: "#ffffff",
          fontFamily: "Heebo, system-ui, -apple-system, sans-serif",
          direction: "rtl",
          textAlign: "right",
        }}
      >
        <div
          style={{
            width: "96px",
            height: "96px",
            borderRadius: "28px",
            background: "rgba(255,255,255,0.18)",
            border: "2px solid rgba(255,255,255,0.35)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            marginBottom: "40px",
          }}
        >
          <svg
            width="52"
            height="52"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 4l8 16" stroke={LOGO_COLORS.white} />
            <path d="M20 4l-8 16" stroke={LOGO_COLORS.sky} />
            <path d="M7.5 9.5h9" stroke={LOGO_COLORS.gold} />
          </svg>
        </div>
        <div
          style={{
            fontSize: "84px",
            fontWeight: 800,
            lineHeight: 1.1,
          }}
        >
          {rtlLine("הכספת המשפחתית")}
        </div>
        <div
          style={{
            fontSize: "36px",
            fontWeight: 500,
            color: "rgba(255,255,255,0.9)",
            maxWidth: "920px",
            lineHeight: 1.35,
            marginTop: "20px",
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-end",
          }}
        >
          <div>{rtlLine("שוברי מתנה, זיכויים ומסמכים של המשפחה,")}</div>
          <div>{rtlLine("עם תזכורות לפני תפוגה")}</div>
        </div>
      </div>
    ),
    { ...size }
  );
}
