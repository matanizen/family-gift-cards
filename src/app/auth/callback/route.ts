import { NextResponse, type NextRequest } from "next/server";
import { getAuthorizedFamilyMember } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * OAuth 2.0 PKCE Callback Route (/auth/callback)
 *
 * After the user signs in with Google, Supabase redirects back here with a
 * one-time `?code=...`. We exchange that code on the server for secure HTTP-only
 * session cookies, then verify the user's email against `public.family_members`.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");

  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(`${origin}/`);
  }

  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=missing_code`);
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    console.error("[/auth/callback] Failed to exchange OAuth code:", error);
    return NextResponse.redirect(`${origin}/login?error=auth_failed`);
  }

  const auth = await getAuthorizedFamilyMember();
  if (auth.status === "authorized") {
    return NextResponse.redirect(`${origin}/`);
  }

  if (auth.status === "unauthorized") {
    return NextResponse.redirect(`${origin}/unauthorized`);
  }

  return NextResponse.redirect(`${origin}/login?error=auth_failed`);
}
