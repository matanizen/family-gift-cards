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

export function buildWhatsAppInviteUrl(params: {
  householdName: string;
  inviteUrl: string;
}): string {
  const text = `היי! הוזמנת להצטרף לכספת המשפחתית "${params.householdName}" — כל שוברי המתנה, הזיכויים והמסמכים שלנו במקום אחד מאובטח.\n\nלהצטרפות מהירה:\n${params.inviteUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/**
 * Builds a WhatsApp share URL that recommends the app to friends so they can
 * create their OWN isolated family vault (never links to the sender's vault).
 */
export function buildRecommendAppWhatsAppUrl(appOrigin: string): string {
  const cleanOrigin = appOrigin.replace(/\/+$/, "");
  const text = `ממליץ בחום על "הכספת המשפחתית" — אפליקציה מעולה לניהול כל שוברי המתנה, הזיכויים והמסמכים של המשפחה במקום אחד מאובטח ומוצפן (כולל תזכורות תפוגה וברקודים לקופה).\n\nלפתיחת כספת משפחתית פרטית משלכם בחינם:\n${cleanOrigin}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

