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

export interface IntakeTokenSummary {
  id: string;
  label: string;
  tokenPrefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

const MAX_TOKENS_PER_MEMBER = 5;
const uuidSchema = z.string().uuid();

function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function isMissingTableError(err: { code?: string; message?: string } | null) {
  if (!err) return false;
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    err.message?.includes("family_intake_tokens") === true
  );
}

export async function listIntakeTokensAction(): Promise<{
  tokens?: IntakeTokenSummary[];
  migrationRequired?: boolean;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "יש להתחבר כדי לצפות בטוקנים אישיים." };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("family_intake_tokens")
    .select("id, label, token_prefix, last_used_at, created_at")
    .eq("household_id", auth.member.householdId)
    .eq("member_email", auth.member.email)
    .order("created_at", { ascending: false });

  if (error) {
    if (isMissingTableError(error)) {
      console.error("[listIntakeTokensAction] Migration 004_intake_tokens.sql is missing:", error);
      return { tokens: [], migrationRequired: true, error: SERVICE_UNAVAILABLE_MESSAGE };
    }
    console.error("[listIntakeTokensAction] Query failed:", error);
    return { error: "טעינת הטוקנים נכשלה." };
  }

  const tokens: IntakeTokenSummary[] = (data ?? []).map((row) => ({
    id: row.id as string,
    label: row.label as string,
    tokenPrefix: row.token_prefix as string,
    lastUsedAt: (row.last_used_at as string | null) ?? null,
    createdAt: row.created_at as string,
  }));

  return { tokens };
}

export async function createIntakeTokenAction(
  rawLabel?: string,
  expectedHouseholdId?: string
): Promise<{
  token?: IntakeTokenSummary;
  rawSecret?: string;
  migrationRequired?: boolean;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "אין הרשאה ליצור טוקן." };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  const label = (rawLabel ?? "").trim().slice(0, 60) || "iPhone Shortcut";
  const supabase = await createSupabaseServerClient();

  const { count, error: countErr } = await supabase
    .from("family_intake_tokens")
    .select("id", { count: "exact", head: true })
    .eq("household_id", auth.member.householdId)
    .eq("member_email", auth.member.email);

  if (countErr) {
    if (isMissingTableError(countErr)) {
      console.error("[createIntakeTokenAction] Migration 004_intake_tokens.sql is missing:", countErr);
      return {
        migrationRequired: true,
        error: SERVICE_UNAVAILABLE_MESSAGE,
      };
    }
    console.error("[createIntakeTokenAction] Count failed:", countErr);
    return { error: "בדיקת טוקנים קיימים נכשלה." };
  }

  if ((count ?? 0) >= MAX_TOKENS_PER_MEMBER) {
    return {
      error: `ניתן להחזיק עד ${MAX_TOKENS_PER_MEMBER} טוקנים פעילים במקביל. בטל טוקן ישן ונסה שוב.`,
    };
  }

  const rawSecret = `fv_${randomBytes(24).toString("base64url")}`;
  const tokenHash = hashToken(rawSecret);
  const tokenPrefix = `${rawSecret.slice(0, 10)}…`;

  const { data, error } = await supabase
    .from("family_intake_tokens")
    .insert({
      household_id: auth.member.householdId,
      member_email: auth.member.email,
      label,
      token_hash: tokenHash,
      token_prefix: tokenPrefix,
    })
    .select("id, label, token_prefix, last_used_at, created_at")
    .single();

  if (error || !data) {
    console.error("[createIntakeTokenAction] Insert failed:", error);
    return { error: "יצירת הטוקן נכשלה. נסה שוב." };
  }

  return {
    rawSecret,
    token: {
      id: data.id as string,
      label: data.label as string,
      tokenPrefix: data.token_prefix as string,
      lastUsedAt: (data.last_used_at as string | null) ?? null,
      createdAt: data.created_at as string,
    },
  };
}

export async function revokeIntakeTokenAction(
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
    .from("family_intake_tokens")
    .delete()
    .eq("id", tokenId)
    .eq("household_id", auth.member.householdId)
    .eq("member_email", auth.member.email);

  if (error) {
    console.error("[revokeIntakeTokenAction] Delete failed:", error);
    return { error: "ביטול הטוקן נכשל." };
  }

  return {};
}
