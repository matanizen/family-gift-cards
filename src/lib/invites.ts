import { createHash, randomBytes } from "node:crypto";
import type { HouseholdEncryptionMode } from "@/lib/auth";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";

export {
  buildWhatsAppInviteUrl,
  extractInviteDestination,
  sanitizeInternalRedirectPath,
  type HouseholdInviteSummary,
} from "@/lib/invite-utils";

export type InvitePreviewResult =
  | {
      status: "valid";
      inviteId: string;
      householdId: string;
      householdName: string;
      encryptionMode: HouseholdEncryptionMode;
      role: "admin" | "member";
      expiresAt: string;
      remainingUses: number;
    }
  | {
      status: "expired" | "exhausted" | "not_found" | "unconfigured";
    };

export function hashInviteToken(rawToken: string): string {
  return createHash("sha256").update(rawToken.trim()).digest("hex");
}

export function generateRawInviteToken(): string {
  // 24 random bytes -> 32 URL-safe characters (~192 bits of entropy)
  return randomBytes(24).toString("base64url");
}

/**
 * Server-only safe invite preview for `/join/[token]`.
 * Uses Service Role client because invited guests are not household members yet.
 * Never returns vault items, emails, or key material.
 */
export async function previewHouseholdInvite(
  rawToken: string
): Promise<InvitePreviewResult> {
  const clean = rawToken.trim();
  if (!/^[A-Za-z0-9_-]{12,128}$/.test(clean)) {
    return { status: "not_found" };
  }

  const service = createSupabaseServiceRoleClient();
  if (!service) {
    console.error(
      "[previewHouseholdInvite] SUPABASE_SERVICE_ROLE_KEY is not configured."
    );
    return { status: "unconfigured" };
  }

  const tokenHash = hashInviteToken(clean);
  const { data, error } = await service
    .from("household_invites")
    .select(
      `
      id,
      household_id,
      role,
      expires_at,
      max_uses,
      use_count,
      households (
        id,
        name,
        encryption_mode
      )
    `
    )
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (error || !data) {
    return { status: "not_found" };
  }

  const row = data as {
    id: string;
    household_id: string;
    role: string;
    expires_at: string;
    max_uses: number;
    use_count: number;
    households:
      | { id: string; name: string; encryption_mode: string | null }
      | { id: string; name: string; encryption_mode: string | null }[]
      | null;
  };

  if (new Date(row.expires_at).getTime() <= Date.now()) {
    return { status: "expired" };
  }

  if (row.use_count >= row.max_uses) {
    return { status: "exhausted" };
  }

  const household = Array.isArray(row.households)
    ? row.households[0]
    : row.households;

  if (!household) {
    return { status: "not_found" };
  }

  return {
    status: "valid",
    inviteId: row.id,
    householdId: row.household_id,
    householdName: household.name || "הכספת המשפחתית",
    encryptionMode: household.encryption_mode === "e2ee" ? "e2ee" : "standard",
    role: row.role === "admin" ? "admin" : "member",
    expiresAt: row.expires_at,
    remainingUses: Math.max(0, row.max_uses - row.use_count),
  };
}
