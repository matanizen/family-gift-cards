export interface HouseholdInviteSummary {
  id: string;
  role: "admin" | "member";
  expiresAt: string;
  maxUses: number;
  useCount: number;
  createdAt: string;
  createdByEmail: string;
}

/**
 * Validates that an internal redirect path (such as `?next=/join/...`) stays
 * strictly on this origin, blocking open redirects like `//evil.com` or `https://...`.
 */
export function sanitizeInternalRedirectPath(
  rawPath: string | null | undefined,
  fallback = "/"
): string {
  if (!rawPath) return fallback;
  const trimmed = rawPath.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\")
  ) {
    return fallback;
  }
  if (/[\r\n]/.test(trimmed)) return fallback;
  return trimmed;
}

/**
 * Extracts a clean invite token (and optional URL hash such as `#vk=...`)
 * from either a pasted full invite URL, a full WhatsApp invite message,
 * `/join/<token>`, or a bare token string.
 */
export function extractInviteDestination(
  rawInput: string
): { token: string; hash: string } | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  let pathPart = trimmed;
  let hashPart = "";

  // Try parsing as full URL (or find a URL inside a pasted WhatsApp message)
  const urlMatch = trimmed.match(/https?:\/\/[^\s]+/i);
  const candidate = urlMatch ? urlMatch[0] : trimmed;

  if (/^https?:\/\//i.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      pathPart = parsed.pathname;
      hashPart = parsed.hash || "";
    } catch {
      return null;
    }
  } else {
    const hashIdx = candidate.indexOf("#");
    if (hashIdx >= 0) {
      pathPart = candidate.slice(0, hashIdx);
      hashPart = candidate.slice(hashIdx);
    } else {
      pathPart = candidate;
    }
  }

  // Strip query string if present
  const qIdx = pathPart.indexOf("?");
  if (qIdx >= 0) {
    pathPart = pathPart.slice(0, qIdx);
  }

  // Match `/join/<token>` or bare `<token>`
  const joinMatch = pathPart.match(/\/join\/([A-Za-z0-9_-]{12,128})\/?$/);
  const token = joinMatch
    ? joinMatch[1]
    : /^[A-Za-z0-9_-]{12,128}$/.test(pathPart)
      ? pathPart
      : null;

  if (!token) return null;
  return { token, hash: hashPart };
}

/**
 * Returns true if a URL or string carries an embedded vault key fragment (`#vk=`).
 */
export function hasVaultKeyFragment(rawUrl: string): boolean {
  return /(?:^|#|&|\?)vk=/i.test(rawUrl);
}

/**
 * Strips any `#...` URL fragment (such as `#vk=...`) so raw client-side secrets
 * can never be transmitted in third-party share URLs (`wa.me`, native share, etc.).
 */
export function stripUrlFragment(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const hashIdx = trimmed.indexOf("#");
  return hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
}

/**
 * Computes a sanitized `/join/<token>` address-bar path by stripping any `vk`
 * query parameter and any fragment (especially `#vk=...`, even if malformed or
 * truncated) so sensitive key material never lingers in `window.location` or history.
 */
export function buildSanitizedJoinLocation(
  pathname: string,
  search: string,
  hash: string
): { cleanedUrl: string; changed: boolean } {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  let searchChanged = false;
  for (const key of Array.from(params.keys())) {
    if (key.toLowerCase() === "vk") {
      params.delete(key);
      searchChanged = true;
    }
  }
  const nextSearch = params.toString();
  const formattedSearch = nextSearch ? `?${nextSearch}` : "";
  const hasHash = Boolean(hash && hash.length > 0);
  const cleanedUrl = `${pathname}${formattedSearch}`;
  return {
    cleanedUrl,
    changed: searchChanged || hasHash,
  };
}

/**
 * Enforces single-use (`1`) invites for zero-knowledge E2EE households regardless
 * of requested maxUses, while clamping standard households to `1..10`.
 */
export function resolveInviteMaxUses(
  encryptionMode: "standard" | "e2ee",
  requestedMaxUses = 5
): number {
  if (encryptionMode === "e2ee") {
    return 1;
  }
  const normalized = Number.isFinite(requestedMaxUses)
    ? Math.floor(requestedMaxUses)
    : 5;
  return Math.min(10, Math.max(1, normalized));
}

export function buildWhatsAppInviteUrl(params: {
  householdName: string;
  inviteUrl: string;
  isE2ee?: boolean;
}): string {
  // Never permit raw vault keys or any `#...` fragment in third-party share URLs.
  const safeInviteUrl = stripUrlFragment(params.inviteUrl);
  if (hasVaultKeyFragment(safeInviteUrl)) {
    throw new Error("Vault keys must never be sent via third-party share URLs.");
  }

  const e2eeNote = params.isE2ee
    ? "\n\n(הכספת מוצפנת מקצה לקצה — את סיסמת הפתיחה אעביר לך בנפרד.)"
    : "";
  const text = `היי! הוזמנת להצטרף לכספת המשפחתית "${params.householdName}" — כל שוברי המתנה, הזיכויים והמסמכים שלנו במקום אחד מאובטח.\n\nלהצטרפות מהירה:\n${safeInviteUrl}${e2eeNote}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/**
 * Builds a WhatsApp share URL that recommends the app to friends so they can
 * create their OWN isolated family vault (never links to the sender's vault).
 */
export function buildRecommendAppWhatsAppUrl(appOrigin: string): string {
  const cleanOrigin = stripUrlFragment(appOrigin).replace(/\/+$/, "");
  const text = `ממליץ בחום על "הכספת המשפחתית" — אפליקציה מעולה לניהול כל שוברי המתנה, הזיכויים והמסמכים של המשפחה במקום אחד מאובטח ומוצפן (כולל תזכורות תפוגה וברקודים לקופה).\n\nלפתיחת כספת משפחתית פרטית משלכם בחינם:\n${cleanOrigin}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

