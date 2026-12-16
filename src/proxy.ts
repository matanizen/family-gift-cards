import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { sanitizeInternalRedirectPath } from "@/lib/invite-utils";
import { getSupabaseConfig, isSupabaseConfigured } from "@/lib/supabase/config";

const PUBLIC_PATHS = [
  "/login",
  "/auth/callback",
  "/unauthorized",
  "/join",
  "/privacy",
  "/terms",
];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`)
  );
}

/**
 * Next.js 16 Proxy (replaces middleware.ts).
 *
 * Performance & security optimizations:
 * 1. Skip `/api/*` and `/auth/callback` immediately — those routes verify auth
 *    directly without paying a duplicate JWT/network check in Proxy.
 * 2. Use `supabase.auth.getClaims()` instead of `getUser()` so valid asymmetric
 *    JWTs are verified locally via cached JWKS in ~0ms (still auto-refreshing
 *    expired session cookies automatically).
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (
    !isSupabaseConfigured() ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/auth/callback")
  ) {
    return NextResponse.next();
  }

  let supabaseResponse = NextResponse.next({ request });
  const { url, anonKey } = getSupabaseConfig();

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          supabaseResponse.cookies.set(name, value, options);
        });
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const isSignedIn = Boolean(data?.claims?.sub);

  if (!isSignedIn && !isPublicPath(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    const intended = `${pathname}${search}`;
    if (pathname !== "/") {
      const safeIntended = sanitizeInternalRedirectPath(intended, "");
      if (safeIntended) {
        loginUrl.searchParams.set("next", safeIntended);
      }
    }
    return NextResponse.redirect(loginUrl);
  }

  if (isSignedIn && pathname === "/login") {
    const rawNext = request.nextUrl.searchParams.get("next");
    const safeNext = sanitizeInternalRedirectPath(rawNext, "/");
    const targetUrl = new URL(safeNext, request.nextUrl.origin);
    return NextResponse.redirect(targetUrl);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    /*
     * Run on application pages only — exclude static assets, PWA icons,
     * SEO/OpenGraph routes, favicon, and manifest.webmanifest so iOS Home Screen
     * metadata and WhatsApp link previews load cleanly.
     */
    "/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|robots.txt|sitemap.xml|opengraph-image|apple-touch-icon.png|icons/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
