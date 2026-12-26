"use server";

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import {
  HOUSEHOLD_MISMATCH_ERROR,
  getAuthorizedFamilyMember,
  isExpectedHouseholdMatch,
} from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { SERVICE_UNAVAILABLE_MESSAGE } from "@/lib/service-unavailable";

export interface McpReadTokenSummary {
  id: string;
  label: string;
  tokenPrefix: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

const MAX_MCP_TOKENS_PER_MEMBER = 5;
const TOKEN_TTL_DAYS = 90;
const uuidSchema = z.string().uuid();

function hashMcpToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function isMissingMcpTableError(
  err: { code?: string; message?: string } | null
) {
  if (!err) return false;
  return err.code === "42P01" || err.code === "PGRST205";
}

export async function listMcpReadTokensAction(): Promise<{
  tokens?: McpReadTokenSummary[];
  migrationRequired?: boolean;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "יש להתחבר כדי לצפות בטוקני קריאה ל-MCP." };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("family_mcp_tokens")
    .select("id, label, token_prefix, expires_at, last_used_at, created_at")
    .eq("household_id", auth.member.householdId)
    .eq("member_email", auth.member.email)
    .order("created_at", { ascending: false });

  if (error) {
    if (isMissingMcpTableError(error)) {
      console.error("[listMcpTokensAction] Migration 010_mcp_read_tokens.sql is missing:", error);
      return { tokens: [], migrationRequired: true, error: SERVICE_UNAVAILABLE_MESSAGE };
    }
    console.error("[listMcpReadTokensAction] Query failed:", error);
    return { error: "טעינת טוקני ה-MCP נכשלה." };
  }

  const tokens: McpReadTokenSummary[] = (data ?? []).map((row) => ({
    id: row.id as string,
    label: row.label as string,
    tokenPrefix: row.token_prefix as string,
    expiresAt: (row.expires_at as string | null) ?? null,
    lastUsedAt: (row.last_used_at as string | null) ?? null,
    createdAt: row.created_at as string,
  }));

  return { tokens };
}

export async function createMcpReadTokenAction(
  rawLabel?: string,
  expectedHouseholdId?: string
): Promise<{
  token?: McpReadTokenSummary;
  rawSecret?: string;
  migrationRequired?: boolean;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה ליצור טוקן קריאה ל-MCP." };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  const label =
    (rawLabel ?? "").trim().slice(0, 60) || "AI Chief of Staff (MCP)";
  const supabase = await createSupabaseServerClient();

  const { count, error: countErr } = await supabase
    .from("family_mcp_tokens")
    .select("id", { count: "exact", head: true })
    .eq("household_id", auth.member.householdId)
    .eq("member_email", auth.member.email);

  if (countErr) {
    if (isMissingMcpTableError(countErr)) {
      console.error("[createMcpReadTokenAction] Migration 010_mcp_read_tokens.sql is missing:", countErr);
      return {
        migrationRequired: true,
        error: SERVICE_UNAVAILABLE_MESSAGE,
      };
    }
    console.error("[createMcpReadTokenAction] Count failed:", countErr);
    return { error: "בדיקת טוקנים קיימים נכשלה." };
  }

  if ((count ?? 0) >= MAX_MCP_TOKENS_PER_MEMBER) {
    return {
      error: `ניתן להחזיק עד ${MAX_MCP_TOKENS_PER_MEMBER} טוקני קריאה פעילים במקביל. בטל טוקן ישן ונסה שוב.`,
    };
  }

  // `fvr_` prefix clearly distinguishes Read-Only MCP tokens from `fv_` write intake tokens
  const rawSecret = `fvr_${randomBytes(32).toString("base64url")}`;
  const tokenHash = hashMcpToken(rawSecret);
  const tokenPrefix = `${rawSecret.slice(0, 11)}…`;
  const expiresAt = new Date(
    Date.now() + TOKEN_TTL_DAYS * 86_400_000
  ).toISOString();

  const { data, error } = await supabase
    .from("family_mcp_tokens")
    .insert({
      household_id: auth.member.householdId,
      member_email: auth.member.email,
      label,
      token_hash: tokenHash,
      token_prefix: tokenPrefix,
      expires_at: expiresAt,
    })
    .select("id, label, token_prefix, expires_at, last_used_at, created_at")
    .single();

  if (error || !data) {
    console.error("[createMcpReadTokenAction] Insert failed:", error);
    return { error: "יצירת טוקן ה-MCP נכשלה. נסה שוב." };
  }

  return {
    rawSecret,
    token: {
      id: data.id as string,
      label: data.label as string,
      tokenPrefix: data.token_prefix as string,
      expiresAt: (data.expires_at as string | null) ?? expiresAt,
      lastUsedAt: (data.last_used_at as string | null) ?? null,
      createdAt: data.created_at as string,
    },
  };
}

export async function revokeMcpReadTokenAction(
  tokenId: string,
  expectedHouseholdId?: string
): Promise<{ error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה לבטל טוקן." };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  if (!uuidSchema.safeParse(tokenId).success) {
    return { error: "מזהה טוקן לא תקין." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("family_mcp_tokens")
    .delete()
    .eq("id", tokenId)
    .eq("household_id", auth.member.householdId)
    .eq("member_email", auth.member.email);

  if (error) {
    console.error("[revokeMcpReadTokenAction] Delete failed:", error);
    return { error: "ביטול הטוקן נכשל." };
  }

  return {};
}
