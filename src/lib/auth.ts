import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface FamilyMember {
  id: string;
  email: string;
  displayName: string;
  role: "admin" | "member";
  createdAt: string;
}

export type AuthCheckResult =
  | { status: "unconfigured" }
  | { status: "unauthenticated" }
  | { status: "unauthorized"; email: string }
  | { status: "authorized"; member: FamilyMember; email: string };

/**
 * Server-side Data Access Layer (DAL) authorization check.
 *
 * Security best practice:
 * 1. Always call `supabase.auth.getUser()` (NOT `getSession()`) on the server —
 *    `getUser()` validates the JWT signature against Supabase Auth every time.
 * 2. Verify that the authenticated user's email exists in `public.family_members`
 *    (which is itself enforced by PostgreSQL Row-Level Security).
 */
export async function getAuthorizedFamilyMember(): Promise<AuthCheckResult> {
  if (!isSupabaseConfigured()) {
    return { status: "unconfigured" };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user?.email) {
    return { status: "unauthenticated" };
  }

  const normalizedEmail = user.email.trim().toLowerCase();

  const { data: memberRow, error: memberError } = await supabase
    .from("family_members")
    .select("id, email, display_name, role, created_at")
    .eq("email", normalizedEmail)
    .maybeSingle();

  if (memberError || !memberRow) {
    return { status: "unauthorized", email: normalizedEmail };
  }

  return {
    status: "authorized",
    email: normalizedEmail,
    member: {
      id: memberRow.id,
      email: memberRow.email,
      displayName: memberRow.display_name,
      role: memberRow.role === "admin" ? "admin" : "member",
      createdAt: memberRow.created_at,
    },
  };
}
