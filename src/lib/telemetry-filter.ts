/**
 * Privacy filter for client-side telemetry (Vercel Web Analytics & Speed Insights).
 *
 * Prevents live secrets or bearer tokens embedded in route paths, query strings,
 * or URL fragments (such as `/join/<invite-token>`, `/login?next=...`, `/auth/callback`,
 * or `#vk=...`) from ever being recorded by third-party measurement endpoints.
 */

const SENSITIVE_PATH_PREFIXES = ["/join", "/login", "/auth"] as const;

function normalizePathname(rawPathname: string): string {
  const lower = rawPathname.trim().toLowerCase();
  if (!lower || lower === "/") return "/";
  return lower.replace(/\/+$/, "");
}

/**
 * Returns true if the given pathname belongs to a sensitive auth or invite route
 * that must never emit telemetry events (or load third-party measurement scripts).
 */
export function isSensitiveTelemetryPath(
  pathname: string | null | undefined
): boolean {
  if (!pathname) return false;
  const normalized = normalizePathname(pathname);
  return SENSITIVE_PATH_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
  );
}

/**
 * Sanitizes a telemetry URL:
 * - Returns `null` for sensitive routes (`/join/*`, `/login`, `/auth/*`) or unparseable URLs.
 * - Strips all query parameters (`?...`) and fragments (`#...`) from every other URL.
 */
export function sanitizeTelemetryUrl(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const isAbsolute = /^https?:\/\//i.test(trimmed);
  let parsed: URL;
  try {
    parsed = isAbsolute
      ? new URL(trimmed)
      : new URL(trimmed, "https://telemetry.invalid");
  } catch {
    return null;
  }

  if (isSensitiveTelemetryPath(parsed.pathname)) {
    return null;
  }

  // Strip query string and hash fragment completely
  if (isAbsolute) {
    return `${parsed.origin}${parsed.pathname}`;
  }
  return parsed.pathname;
}

/**
 * `beforeSend` middleware for `@vercel/analytics` and `@vercel/speed-insights`.
 * Drops sensitive route events outright (`null`) and strips query/hash from all others.
 */
export function filterTelemetryEvent<T extends { url: string; route?: string }>(
  event: T
): T | null {
  if (!event || typeof event.url !== "string") {
    return null;
  }
  if (event.route && isSensitiveTelemetryPath(event.route)) {
    return null;
  }
  const safeUrl = sanitizeTelemetryUrl(event.url);
  if (!safeUrl) {
    return null;
  }
  return {
    ...event,
    url: safeUrl,
  };
}
