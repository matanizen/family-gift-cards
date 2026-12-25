/**
 * PWA launch colors for both modes (issue #69).
 *
 * The Web App Manifest carries a single background_color/theme_color —
 * there is no per-color-scheme manifest — so the manifest route resolves
 * them per request: the user's manual theme choice (mirrored from
 * localStorage into a cookie by the init script / theme picker) wins,
 * then the Sec-CH-Prefers-Color-Scheme client hint for System users,
 * then light. That keeps the launch splash on the canvas color of the
 * mode the app will actually open in — no light flash in dark mode.
 */

export const THEME_COOKIE_NAME = "family-vault-theme";

/** --surface-canvas in each mode (globals.css). */
export const LIGHT_CANVAS_COLOR = "#edf2f8";
export const DARK_CANVAS_COLOR = "#0a1018";

export interface ManifestColors {
  background_color: string;
  theme_color: string;
}

export function resolveManifestColors(
  themeCookie: string | null | undefined,
  colorSchemeHint: string | null | undefined,
): ManifestColors {
  const dark =
    themeCookie === "dark" ||
    (themeCookie !== "light" && colorSchemeHint === "dark");
  const canvas = dark ? DARK_CANVAS_COLOR : LIGHT_CANVAS_COLOR;
  return { background_color: canvas, theme_color: canvas };
}
