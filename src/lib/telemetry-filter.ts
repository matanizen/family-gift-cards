/**
 * Privacy filter for client-side telemetry (Vercel Web Analytics & Speed Insights).
 *
 * Prevents live secrets or bearer tokens embedded in route paths, query strings,
 * or URL fragments (such as `/join/<invite-token>`, `/login?next=...`, `/auth/callback`,
 * or `#vk=...`) from ever being recorded by third-party measurement endpoints.
 */

const SENSITIVE_PATH_PREFIXES = ["/join", "/login", "/auth"] as const;

/**
 * Repeatedly decodes percent-encoded pathnames (e.g. `/%6aoin/...`, `/join%2f...`,
 * `/%256aoin/...`) up to 5 passes. Returns `null` on malformed encodings so
 * callers fail closed.
 */
function decodeAndNormalizePathname(rawPathname: string): string | null {
  let current = rawPathname.trim();
  for (let i = 0; i < 5; i += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (decoded === current) break;
    current = decoded;
  }

  // Strip any decoded query/fragment smuggled inside a percent-encoded path
  // (e.g. `/login%3fnext=...` -> `/login?next=...` -> `/login`)
  const cutIdx = current.search(/[?#]/);
  if (cutIdx >= 0) {
    current = current.slice(0, cutIdx);
  }

  const lower = current.trim().toLowerCase().replace(/\/+/g, "/");
  if (!lower || lower === "/") return "/";
  return lower.replace(/\/+$/, "");
}

/**
 * Returns true if the given pathname belongs to a sensitive auth or invite route
 * (including percent-encoded or malformed variants) that must never emit
 * telemetry events or load third-party measurement scripts.
 */
export function isSensitiveTelemetryPath(
  pathname: string | null | undefined
): boolean {
  if (!pathname) return false;
  const normalized = decodeAndNormalizePathname(pathname);
  // Fail closed on malformed percent-encodings
  if (normalized === null) return true;
  return SENSITIVE_PATH_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
  );
}

/**
 * Sanitizes a telemetry URL:
 * - Returns `null` for sensitive routes (`/join/*`, `/login`, `/auth/*`,
 *   including percent-encoded variants) or unparseable/malformed URLs.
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
