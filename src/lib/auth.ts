import { cache } from "react";
import { cookies } from "next/headers";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const ACTIVE_HOUSEHOLD_COOKIE = "fv_household_id";

export type HouseholdEncryptionMode = "standard" | "e2ee";

export interface HouseholdSummary {
  id: string;
  name: string;
  role: "admin" | "member";
  encryptionMode: HouseholdEncryptionMode;
}

export interface FamilyMember {
  id: string;
  householdId: string;
  householdName: string;
  encryptionMode: HouseholdEncryptionMode;
  email: string;
  displayName: string;
  role: "admin" | "member";
  createdAt: string;
}

export type AuthCheckResult =
  | { status: "unconfigured" }
  | { status: "unauthenticated" }
  | { status: "unauthorized"; email: string; userId?: string }
  | {
      status: "authorized";
      member: FamilyMember;
      households: HouseholdSummary[];
      /** Server-only wrapped DEK for Option 1 envelope encryption — NEVER pass to client! */
      wrappedDek: string | null;
      email: string;
      userId?: string;
    };

interface JoinedHouseholdRow {
  id: string;
  name: string;
  encryption_mode: string | null;
  wrapped_dek: string | null;
}

interface MemberQueryRow {
  id: string;
  household_id: string;
  email: string;
  display_name: string;
  role: string;
  created_at: string;
  households: JoinedHouseholdRow | JoinedHouseholdRow[] | null;
}

function unwrapHousehold(
  raw: JoinedHouseholdRow | JoinedHouseholdRow[] | null | undefined
): JoinedHouseholdRow | null {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw[0] ?? null;
  return raw;
}

/**
 * Server-side Data Access Layer (DAL) multi-household authorization check,
 * memoized per request via React `cache()` so multiple callers in one render
 * never repeat DB lookups.
 *
 * Performance + security:
 * - Uses `supabase.auth.getClaims()` to cryptographically verify the JWT locally
 *   (0 network RTT when JWKS is cached), falling back to `getUser()` only if needed.
 * - Loads all households the signed-in email belongs to and selects the active
 *   household via `fv_household_id` HttpOnly cookie (defaulting to the first).
 * - Distinguishes transient DB errors (throws to Next.js `error.tsx` boundary)
 *   from genuine non-member accounts (`unauthorized` -> onboarding in Phase 5B).
 */
export const getAuthorizedFamilyMember = cache(
  async (): Promise<AuthCheckResult> => {
    if (!isSupabaseConfigured()) {
      return { status: "unconfigured" };
    }

    const supabase = await createSupabaseServerClient();

    let email: string | null = null;
    let userId: string | undefined;
    const { data: claimsData, error: claimsError } =
      await supabase.auth.getClaims();

    if (!claimsError && typeof claimsData?.claims?.email === "string") {
      email = claimsData.claims.email;
      if (typeof claimsData.claims.sub === "string") {
        userId = claimsData.claims.sub;
      }
    } else {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();
      if (!userError && user?.email) {
        email = user.email;
        userId = user.id;
      }
    }

    if (!email) {
      return { status: "unauthenticated" };
    }

    const normalizedEmail = email.trim().toLowerCase();

    const { data: memberRows, error: memberError } = await supabase
      .from("family_members")
      .select(
        `
        id,
        household_id,
        email,
        display_name,
        role,
        created_at,
        households (
          id,
          name,
          encryption_mode,
          wrapped_dek
        )
      `
      )
      .eq("email", normalizedEmail)
      .order("created_at", { ascending: true });

    if (memberError) {
      console.error("[auth] Failed to query family_members:", memberError);
      throw new Error(
        "לא הצלחנו לאמת את פרטי הגישה מול מסד הנתונים. נסה שוב."
      );
    }

    const rows = (memberRows ?? []) as unknown as MemberQueryRow[];
    if (rows.length === 0) {
      return { status: "unauthorized", email: normalizedEmail, userId };
    }

    let preferredHouseholdId: string | undefined;
    try {
      const cookieStore = await cookies();
      preferredHouseholdId = cookieStore.get(ACTIVE_HOUSEHOLD_COOKIE)?.value;
    } catch {
      preferredHouseholdId = undefined;
    }

    const selectedRow =
      (preferredHouseholdId
        ? rows.find((r) => r.household_id === preferredHouseholdId)
        : undefined) ?? rows[0];

    const selectedHousehold = unwrapHousehold(selectedRow.households);
    const encryptionMode: HouseholdEncryptionMode =
      selectedHousehold?.encryption_mode === "e2ee" ? "e2ee" : "standard";

    const households: HouseholdSummary[] = rows.map((row) => {
      const h = unwrapHousehold(row.households);
      return {
        id: row.household_id,
        name: h?.name?.trim() || "הכספת המשפחתית",
        role: row.role === "admin" ? "admin" : "member",
        encryptionMode: h?.encryption_mode === "e2ee" ? "e2ee" : "standard",
      };
    });

    return {
      status: "authorized",
      email: normalizedEmail,
      userId,
      households,
      wrappedDek: selectedHousehold?.wrapped_dek ?? null,
      member: {
        id: selectedRow.id,
        householdId: selectedRow.household_id,
        householdName: selectedHousehold?.name?.trim() || "הכספת המשפחתית",
        encryptionMode,
        email: selectedRow.email,
        displayName: selectedRow.display_name,
        role: selectedRow.role === "admin" ? "admin" : "member",
        createdAt: selectedRow.created_at,
      },
    };
  }
);
