import { cache } from "react";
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
 * Server-side Data Access Layer (DAL) authorization check, memoized per request
 * via React `cache()` so multiple callers in one render never repeat DB lookups.
 *
 * Performance + security:
 * - Uses `supabase.auth.getClaims()` to cryptographically verify the JWT locally
 *   (0 network RTT when JWKS is cached), falling back to `getUser()` only if needed.
 * - Distinguishes transient DB errors (throws to Next.js `error.tsx` boundary)
 *   from genuine non-allowlisted accounts (`unauthorized`).
 */
export const getAuthorizedFamilyMember = cache(
  async (): Promise<AuthCheckResult> => {
    if (!isSupabaseConfigured()) {
      return { status: "unconfigured" };
    }

    const supabase = await createSupabaseServerClient();

    let email: string | null = null;
    const { data: claimsData, error: claimsError } =
      await supabase.auth.getClaims();

    if (!claimsError && typeof claimsData?.claims?.email === "string") {
      email = claimsData.claims.email;
    } else {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();
      if (!userError && user?.email) {
        email = user.email;
      }
    }

    if (!email) {
      return { status: "unauthenticated" };
    }

    const normalizedEmail = email.trim().toLowerCase();

    const { data: memberRow, error: memberError } = await supabase
      .from("family_members")
      .select("id, email, display_name, role, created_at")
      .eq("email", normalizedEmail)
      .maybeSingle();

    if (memberError) {
      console.error("[auth] Failed to query family_members:", memberError);
      throw new Error("לא הצלחנו לאמת את פרטי הגישה מול מסד הנתונים. נסה שוב.");
    }

    if (!memberRow) {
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
);
