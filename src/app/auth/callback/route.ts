import { NextResponse, type NextRequest } from "next/server";
import { sanitizeInternalRedirectPath } from "@/lib/invite-utils";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * OAuth 2.0 PKCE Callback Route (/auth/callback)
 *
 * Exchanges the one-time `?code=...` for HTTP-only session cookies, supports a
 * safe internal `?next=` destination (e.g. `/join/<token>`), and routes signed-in
 * users without any household directly to `/onboarding`.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const oauthError = searchParams.get("error");
  const rawNext = searchParams.get("next");
  const safeNext = rawNext ? sanitizeInternalRedirectPath(rawNext, "") : "";

  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(`${origin}/`);
  }

  if (oauthError === "access_denied") {
    return NextResponse.redirect(`${origin}/login?error=auth_cancelled`);
  }

  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=missing_code`);
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data.user?.email) {
    console.error("[/auth/callback] Failed to exchange OAuth code:", error);
    return NextResponse.redirect(`${origin}/login?error=auth_failed`);
  }

  // If the user came from an invite link (e.g. /join/<token>), send them straight back
  if (safeNext && safeNext.startsWith("/join/")) {
    return NextResponse.redirect(`${origin}${safeNext}`);
  }

  const normalizedEmail = data.user.email.trim().toLowerCase();
  const { data: memberRows, error: memberError } = await supabase
    .from("family_members")
    .select("id")
    .eq("email", normalizedEmail)
    .limit(1);

  if (memberError) {
    console.error("[/auth/callback] Failed to check family_members:", memberError);
    return NextResponse.redirect(`${origin}/login?error=auth_failed`);
  }

  if (memberRows && memberRows.length > 0) {
    return NextResponse.redirect(`${origin}${safeNext || "/"}`);
  }

  return NextResponse.redirect(`${origin}/onboarding`);
}
