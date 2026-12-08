import { NextResponse, type NextRequest } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * OAuth 2.0 PKCE Callback Route (/auth/callback)
 *
 * Exchanges the one-time `?code=...` for HTTP-only session cookies and uses
 * the user returned directly by `exchangeCodeForSession` to check membership
 * in `public.family_members` without a redundant `getUser()` round-trip.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const oauthError = searchParams.get("error");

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

  const normalizedEmail = data.user.email.trim().toLowerCase();
  const { data: memberRow, error: memberError } = await supabase
    .from("family_members")
    .select("id")
    .eq("email", normalizedEmail)
    .maybeSingle();

  if (memberError) {
    console.error("[/auth/callback] Failed to check family_members:", memberError);
    return NextResponse.redirect(`${origin}/login?error=auth_failed`);
  }

  if (memberRow) {
    return NextResponse.redirect(`${origin}/`);
  }

  return NextResponse.redirect(`${origin}/unauthorized`);
}
