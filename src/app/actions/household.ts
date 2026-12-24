"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import {
  ACTIVE_HOUSEHOLD_COOKIE,
  HOUSEHOLD_MISMATCH_ERROR,
  getAuthorizedFamilyMember,
  isExpectedHouseholdMatch,
} from "@/lib/auth";
import { resolveHouseholdDek } from "@/lib/crypto/household-dek";
import {
  generateRawInviteToken,
  hashInviteToken,
  resolveInviteMaxUses,
  type HouseholdInviteSummary,
} from "@/lib/invites";
import { getHouseholdUsageSnapshot } from "@/lib/quotas";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import {
  createSupabaseServerClient,
  createSupabaseServiceRoleClient,
} from "@/lib/supabase/server";

const VAULT_STORAGE_BUCKET = "vault-files";
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

const createHouseholdSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "שם הכספת חייב להכיל לפחות 2 תווים")
    .max(80, "שם הכספת ארוך מדי (עד 80 תווים)"),
  displayName: z
    .string()
    .trim()
    .min(1, "יש להזין שם תצוגה")
    .max(60, "שם התצוגה ארוך מדי"),
});

const renameHouseholdSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "שם הכספת חייב להכיל לפחות 2 תווים")
    .max(80, "שם הכספת ארוך מדי (עד 80 תווים)"),
});

const createInviteSchema = z.object({
  role: z.enum(["member", "admin"]).default("member"),
  expiresInDays: z.number().int().min(1).max(30).default(7),
  maxUses: z.number().int().min(1).max(20).default(5),
});

const acceptInviteSchema = z.object({
  token: z.string().trim().min(12).max(128),
  displayName: z
    .string()
    .trim()
    .min(1, "יש להזין שם תצוגה")
    .max(60, "שם התצוגה ארוך מדי"),
});

async function setActiveHouseholdCookie(householdId: string | null) {
  const cookieStore = await cookies();
  if (!householdId) {
    cookieStore.delete(ACTIVE_HOUSEHOLD_COOKIE);
    return;
  }
  cookieStore.set(ACTIVE_HOUSEHOLD_COOKIE, householdId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
  });
}

/**
 * Clears the HttpOnly `fv_household_id` cookie during Sign Out so a shared
 * device or next login never inherits the previous session's selected vault.
 */
export async function clearActiveHouseholdCookieAction(): Promise<void> {
  await setActiveHouseholdCookie(null);
}

/**
 * Self-serve household creation (used on `/onboarding` and "צור כספת נוספת").
 * Calls the atomic `create_household_with_admin` Postgres RPC so any signed-in
 * Google user can immediately spin up their own isolated family vault.
 */
export async function createHouseholdAction(input: {
  name: string;
  displayName: string;
}): Promise<{ householdId?: string; householdName?: string; error?: string }> {
  if (!isSupabaseConfigured()) {
    return { error: "מצב דמו מקומי — התחברות בענן לא הוגדרה." };
  }

  const parsed = createHouseholdSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "פרטי הכספת אינם תקינים.",
    };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user?.email) {
    return { error: "נדרשת התחברות עם Google כדי ליצור כספת משפחתית." };
  }

  const { data: rpcRows, error: rpcError } = await supabase.rpc(
    "create_household_with_admin",
    {
      p_name: parsed.data.name,
      p_display_name: parsed.data.displayName,
    }
  );

  if (rpcError) {
    console.error("[createHouseholdAction] RPC failed:", rpcError);
    if (rpcError.message?.includes("MAX_HOUSEHOLDS_REACHED")) {
      return {
        error:
          "הגעת למגבלת 10 כספות למשתמש. ניתן למחוק כספת שאינה בשימוש ונסה שוב.",
      };
    }
    return {
      error: "יצירת הכספת נכשלה. ודא שמיגרציית 005 הורצה ב-Supabase ונסה שוב.",
    };
  }

  const created = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
  const householdId = (created as { household_id?: string } | null)
    ?.household_id;
  if (!householdId) {
    return { error: "יצירת הכספת לא החזירה מזהה. נסה שוב." };
  }

  // Provision Option 1 per-household AES-256 DEK immediately when VAULT_MASTER_KEY is set
  await resolveHouseholdDek({
    householdId,
    wrappedDek: null,
    supabase,
    createIfMissing: true,
  });

  await setActiveHouseholdCookie(householdId);
  revalidatePath("/");
  return { householdId, householdName: parsed.data.name };
}

/**
 * Switches the user's active household vault (for Google accounts belonging to >1 vault).
 */
export async function switchHouseholdAction(
  targetHouseholdId: string
): Promise<{ ok?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "נדרשת התחברות כדי להחליף כספת." };
  }

  const target = auth.households.find((h) => h.id === targetHouseholdId);
  if (!target) {
    return { error: "אין לך הרשאת גישה לכספת שנבחרה." };
  }

  await setActiveHouseholdCookie(target.id);
  revalidatePath("/");
  return { ok: true };
}

/**
 * Renames the active household vault (admin only).
 */
export async function renameHouseholdAction(input: {
  name: string;
  expectedHouseholdId?: string;
}): Promise<{ name?: string; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized" || auth.member.role !== "admin") {
    return { error: "רק מנהל משפחה יכול לשנות את שם הכספת." };
  }
  if (
    !isExpectedHouseholdMatch(
      auth.member.householdId,
      input.expectedHouseholdId
    )
  ) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  const parsed = renameHouseholdSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "שם הכספת אינו תקין." };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("households")
    .update({ name: parsed.data.name })
    .eq("id", auth.member.householdId);

  if (error) {
    console.error("[renameHouseholdAction] Update failed:", error);
    return { error: "שינוי שם הכספת נכשל. נסה שוב." };
  }

  revalidatePath("/");
  return { name: parsed.data.name };
}

/**
 * Leaves the currently active household vault.
 * Prevents leaving an orphaned household if the user is the sole remaining admin
 * while other members are still inside.
 */
export async function leaveHouseholdAction(
  expectedHouseholdId?: string
): Promise<{
  ok?: boolean;
  hasRemainingVaults?: boolean;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "נדרשת התחברות." };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();

  const { data: members, error: membersErr } = await supabase
    .from("family_members")
    .select("id, role")
    .eq("household_id", householdId);

  if (membersErr || !members) {
    console.error("[leaveHouseholdAction] Failed loading members:", membersErr);
    return { error: "לא הצלחנו לבדוק את חברי הכספת. נסה שוב." };
  }

  if (members.length <= 1) {
    return {
      error:
        "אתה החבר היחיד בכספת זו. כדי להסיר אותה לחלוטין השתמש ב\"מחק כספת לצמיתות\".",
    };
  }

  if (auth.member.role === "admin") {
    const otherAdmins = members.filter(
      (m) => m.id !== auth.member.id && m.role === "admin"
    );
    if (otherAdmins.length === 0) {
      return {
        error:
          "אתה המנהל היחיד בכספת. מנה חבר משפחה אחר למנהל לפני שתעזוב, או מחק את הכספת.",
      };
    }
  }

  // Clean up personal push subscriptions and iPhone shortcut tokens for this vault
  await Promise.all([
    supabase
      .from("push_subscriptions")
      .delete()
      .eq("household_id", householdId)
      .eq("member_email", auth.member.email),
    supabase
      .from("family_intake_tokens")
      .delete()
      .eq("household_id", householdId)
      .eq("member_email", auth.member.email),
    supabase
      .from("family_mcp_tokens")
      .delete()
      .eq("household_id", householdId)
      .eq("member_email", auth.member.email),
  ]);

  const { error: deleteErr } = await supabase
    .from("family_members")
    .delete()
    .eq("id", auth.member.id)
    .eq("household_id", householdId);

  if (deleteErr) {
    console.error("[leaveHouseholdAction] Delete membership failed:", deleteErr);
    if (deleteErr.message?.includes("LAST_ADMIN_REQUIRED")) {
      return {
        error:
          "אתה המנהל היחיד בכספת. מנה חבר משפחה אחר למנהל לפני שתעזוב, או מחק את הכספת.",
      };
    }
    return { error: "עזיבת הכספת נכשלה. נסה שוב." };
  }

  const nextHousehold = auth.households.find((h) => h.id !== householdId);
  await setActiveHouseholdCookie(nextHousehold?.id ?? null);
  revalidatePath("/");

  return { ok: true, hasRemainingVaults: Boolean(nextHousehold) };
}

/**
 * Permanently deletes the active household vault, all items, members, invites,
 * and every file in its private Storage folder (admin only, exact-name confirmation).
 */
export async function deleteHouseholdAction(input: {
  confirmName: string;
  expectedHouseholdId?: string;
}): Promise<{ ok?: boolean; hasRemainingVaults?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized" || auth.member.role !== "admin") {
    return { error: "רק מנהל משפחה יכול למחוק את הכספת לצמיתות." };
  }
  if (
    !isExpectedHouseholdMatch(
      auth.member.householdId,
      input.expectedHouseholdId
    )
  ) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  const expected = auth.member.householdName.trim();
  const received = input.confirmName.trim();
  if (!received || received !== expected) {
    return {
      error: `לאישור המחיקה יש להקליד במדויק את שם הכספת: "${expected}".`,
    };
  }

  const householdId = auth.member.householdId;
  const supabase = await createSupabaseServerClient();

  // 1. Collect all storage paths owned by this household (including legacy & _scan-tmp paths)
  const { data: attachments } = await supabase
    .from("item_attachments")
    .select("storage_path")
    .eq("household_id", householdId);

  const storagePaths = new Set<string>(
    (attachments ?? [])
      .map((a) => a.storage_path)
      .filter((p): p is string => Boolean(p))
  );

  const { data: tmpFiles } = await supabase.storage
    .from(VAULT_STORAGE_BUCKET)
    .list(`${householdId}/_scan-tmp`, { limit: 100 });

  for (const file of tmpFiles ?? []) {
    if (file.name && file.name !== ".emptyFolderPlaceholder") {
      storagePaths.add(`${householdId}/_scan-tmp/${file.name}`);
    }
  }

  const allPaths = Array.from(storagePaths);
  const serviceStorageClient = createSupabaseServiceRoleClient();

  const removeStorageBatches = async (
    client: NonNullable<typeof serviceStorageClient> | typeof supabase
  ) => {
    for (let i = 0; i < allPaths.length; i += 100) {
      const batch = allPaths.slice(i, i + 100);
      const { error: storageErr } = await client.storage
        .from(VAULT_STORAGE_BUCKET)
        .remove(batch);
      if (storageErr) {
        console.warn(
          "[deleteHouseholdAction] Partial storage cleanup warning:",
          storageErr
        );
      }
    }
  };

  // Without service_role, user RLS loses access to Storage once `family_members` cascades;
  // when service_role IS configured (production), delete the DB row FIRST so a failed
  // household delete can never destroy user Storage files!
  if (!serviceStorageClient && allPaths.length > 0) {
    await removeStorageBatches(supabase);
  }

  // 2. Delete the household row (cascades items, attachments, members, invites, push, tokens)
  const { error: deleteErr } = await supabase
    .from("households")
    .delete()
    .eq("id", householdId);

  if (deleteErr) {
    console.error("[deleteHouseholdAction] Delete failed:", deleteErr);
    return { error: "מחיקת הכספת נכשלה. נסה שוב." };
  }

  if (serviceStorageClient && allPaths.length > 0) {
    await removeStorageBatches(serviceStorageClient);
  }

  const nextHousehold = auth.households.find((h) => h.id !== householdId);
  await setActiveHouseholdCookie(nextHousehold?.id ?? null);
  revalidatePath("/");

  return { ok: true, hasRemainingVaults: Boolean(nextHousehold) };
}

/**
 * Permanently deletes the signed-in user's account (`auth.users`) along with
 * their memberships, push subscriptions, and intake tokens across all vaults.
 * - Sole-member households are cleanly deleted along with their Storage files.
 * - Shared households where the user is the ONLY admin block deletion with a
 *   clear Hebrew error so a live family vault is never orphaned without an admin.
 */
export async function deleteMyAccountAction(input: {
  confirmEmail: string;
}): Promise<{ ok?: boolean; error?: string }> {
  if (!isSupabaseConfigured()) {
    return { error: "מחיקת חשבון אינה זמינה במצב תצוגת דמו." };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();

  if (userErr || !user || !user.email) {
    return { error: "נדרשת התחברות כדי למחוק את החשבון." };
  }

  const normalizedEmail = user.email.trim().toLowerCase();
  if (input.confirmEmail.trim().toLowerCase() !== normalizedEmail) {
    return {
      error: `לאישור המחיקה יש להקליד במדויק את כתובת האימייל שלך: ${normalizedEmail}`,
    };
  }

  const adminClient = createSupabaseServiceRoleClient();
  if (!adminClient) {
    return {
      error:
        "מחיקת חשבון אוטומטית דורשת הגדרת SUPABASE_SERVICE_ROLE_KEY בשרת.",
    };
  }

  // 1. Inspect every household membership belonging to this user
  const { data: memberships, error: memErr } = await adminClient
    .from("family_members")
    .select("household_id, role")
    .ilike("email", normalizedEmail);

  if (memErr) {
    console.error("[deleteMyAccountAction] Failed reading memberships:", memErr);
    return { error: "שגיאה בבדיקת חברויות הכספת. נסה שוב." };
  }

  const soleHouseholdsToDelete: string[] = [];
  const sharedHouseholdsToLeave: string[] = [];

  for (const membership of memberships ?? []) {
    const householdId = membership.household_id as string;
    const { data: allMembers, error: rosterErr } = await adminClient
      .from("family_members")
      .select("email, role")
      .eq("household_id", householdId);

    if (rosterErr) {
      console.error("[deleteMyAccountAction] Roster read failed:", rosterErr);
      return { error: "שגיאה בבדיקת חברי הכספת. נסה שוב." };
    }

    const others = (allMembers ?? []).filter(
      (m) => (m.email as string).trim().toLowerCase() !== normalizedEmail
    );

    if (others.length === 0) {
      soleHouseholdsToDelete.push(householdId);
    } else {
      const otherAdminExists = others.some((m) => m.role === "admin");
      if (membership.role === "admin" && !otherAdminExists) {
        const { data: hh } = await adminClient
          .from("households")
          .select("name")
          .eq("id", householdId)
          .maybeSingle();
        const name = hh?.name ? `"${hh.name}"` : "המשפחתית";
        return {
          error: `הינך המנהל היחיד בכספת ${name} ויש בה חברים נוספים. מנה מנהל נוסף או מחק את הכספת לפני מחיקת החשבון.`,
        };
      }
      sharedHouseholdsToLeave.push(householdId);
    }
  }

  // 2. Delete sole-member households and clean up their Storage files
  for (const householdId of soleHouseholdsToDelete) {
    const { data: attachments } = await adminClient
      .from("item_attachments")
      .select("storage_path")
      .eq("household_id", householdId);

    const storagePaths = new Set<string>(
      (attachments ?? [])
        .map((a) => a.storage_path)
        .filter((p): p is string => Boolean(p))
    );

    const { data: tmpFiles } = await adminClient.storage
      .from(VAULT_STORAGE_BUCKET)
      .list(`${householdId}/_scan-tmp`, { limit: 100 });

    for (const file of tmpFiles ?? []) {
      if (file.name && file.name !== ".emptyFolderPlaceholder") {
        storagePaths.add(`${householdId}/_scan-tmp/${file.name}`);
      }
    }

    const { error: delHhErr } = await adminClient
      .from("households")
      .delete()
      .eq("id", householdId);

    if (delHhErr) {
      console.error("[deleteMyAccountAction] Household delete failed:", delHhErr);
      return { error: "שגיאה במחיקת הכספת האישית. נסה שוב." };
    }

    const allPaths = Array.from(storagePaths);
    for (let i = 0; i < allPaths.length; i += 100) {
      const batch = allPaths.slice(i, i + 100);
      await adminClient.storage.from(VAULT_STORAGE_BUCKET).remove(batch);
    }
  }

  // 3. Remove memberships & personal credentials from shared households
  if (sharedHouseholdsToLeave.length > 0) {
    await adminClient
      .from("push_subscriptions")
      .delete()
      .ilike("member_email", normalizedEmail)
      .in("household_id", sharedHouseholdsToLeave);

    await adminClient
      .from("family_intake_tokens")
      .delete()
      .ilike("member_email", normalizedEmail)
      .in("household_id", sharedHouseholdsToLeave);

    await adminClient
      .from("family_mcp_tokens")
      .delete()
      .ilike("member_email", normalizedEmail)
      .in("household_id", sharedHouseholdsToLeave);

    const { error: leaveErr } = await adminClient
      .from("family_members")
      .delete()
      .ilike("email", normalizedEmail)
      .in("household_id", sharedHouseholdsToLeave);

    if (leaveErr) {
      console.error("[deleteMyAccountAction] Membership removal failed:", leaveErr);
      return { error: "שגיאה בהסרת החברות מהכספת המשותפת. נסה שוב." };
    }
  }

  // 4. Permanently delete the Supabase Auth user record
  const { error: authDelErr } = await adminClient.auth.admin.deleteUser(user.id);
  if (authDelErr) {
    console.error("[deleteMyAccountAction] Auth deleteUser failed:", authDelErr);
    return { error: "שגיאה במחיקת חשבון ההתחברות. נסה שוב." };
  }

  await setActiveHouseholdCookie(null);
  await supabase.auth.signOut();
  revalidatePath("/");

  return { ok: true };
}

/**
 * Lists currently active invite links for the active household (admin only).
 */
export async function listHouseholdInvitesAction(): Promise<{
  invites?: HouseholdInviteSummary[];
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized" || auth.member.role !== "admin") {
    return { error: "רק מנהל משפחה יכול לנהל קישורי הזמנה." };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("household_invites")
    .select(
      "id, role, expires_at, max_uses, use_count, created_at, created_by_email"
    )
    .eq("household_id", auth.member.householdId)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false });

  if (error) {
    console.error("[listHouseholdInvitesAction] Query failed:", error);
    return { error: "טעינת קישורי ההזמנה נכשלה." };
  }

  const invites: HouseholdInviteSummary[] = (data ?? [])
    .filter((row) => row.use_count < row.max_uses)
    .map((row) => ({
      id: row.id,
      role: row.role === "admin" ? "admin" : "member",
      expiresAt: row.expires_at,
      maxUses: row.max_uses,
      useCount: row.use_count,
      createdAt: row.created_at,
      createdByEmail: row.created_by_email,
    }));

  return { invites };
}

/**
 * Generates a single-reveal 7-day invite link for WhatsApp / copy sharing (admin only).
 * Stores ONLY the SHA-256 hash in `public.household_invites`.
 */
export async function createHouseholdInviteAction(input?: {
  role?: "member" | "admin";
  expiresInDays?: number;
  maxUses?: number;
  expectedHouseholdId?: string;
}): Promise<{
  token?: string;
  invite?: HouseholdInviteSummary;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized" || auth.member.role !== "admin") {
    return { error: "רק מנהל משפחה יכול ליצור קישור הזמנה." };
  }
  if (
    !isExpectedHouseholdMatch(
      auth.member.householdId,
      input?.expectedHouseholdId
    )
  ) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  const parsed = createInviteSchema.safeParse({
    role: input?.role ?? "member",
    expiresInDays: input?.expiresInDays ?? 7,
    maxUses: input?.maxUses ?? 5,
  });
  if (!parsed.success) {
    return { error: "הגדרות ההזמנה אינן תקינות." };
  }

  const effectiveMaxUses = resolveInviteMaxUses(
    auth.member.encryptionMode,
    parsed.data.maxUses
  );

  const rawToken = generateRawInviteToken();
  const tokenHash = hashInviteToken(rawToken);
  const expiresAt = new Date(
    Date.now() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000
  ).toISOString();

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("household_invites")
    .insert({
      household_id: auth.member.householdId,
      token_hash: tokenHash,
      role: parsed.data.role,
      created_by_email: auth.member.email,
      expires_at: expiresAt,
      max_uses: effectiveMaxUses,
    })
    .select(
      "id, role, expires_at, max_uses, use_count, created_at, created_by_email"
    )
    .single();

  if (error || !data) {
    console.error("[createHouseholdInviteAction] Insert failed:", error);
    return { error: "יצירת קישור ההזמנה נכשלה. נסה שוב." };
  }

  return {
    token: rawToken,
    invite: {
      id: data.id,
      role: data.role === "admin" ? "admin" : "member",
      expiresAt: data.expires_at,
      maxUses: data.max_uses,
      useCount: data.use_count,
      createdAt: data.created_at,
      createdByEmail: data.created_by_email,
    },
  };
}

/**
 * Revokes an active household invite link immediately (admin only).
 */
export async function revokeHouseholdInviteAction(
  inviteId: string,
  expectedHouseholdId?: string
): Promise<{ ok?: boolean; error?: string }> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized" || auth.member.role !== "admin") {
    return { error: "רק מנהל משפחה יכול לבטל קישור הזמנה." };
  }
  if (!isExpectedHouseholdMatch(auth.member.householdId, expectedHouseholdId)) {
    return { error: HOUSEHOLD_MISMATCH_ERROR };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("household_invites")
    .delete()
    .eq("id", inviteId)
    .eq("household_id", auth.member.householdId);

  if (error) {
    console.error("[revokeHouseholdInviteAction] Delete failed:", error);
    return { error: "ביטול הקישור נכשל. נסה שוב." };
  }

  return { ok: true };
}

/**
 * Accepts a household invite link for the currently signed-in Google user.
 * Uses Migration 009's single-transaction `redeem_household_invite_tx` RPC via
 * Service Role client (falling back gracefully pre-009) so concurrent joins
 * never suffer CAS false rejections or broken use_count rollbacks.
 */
export async function acceptHouseholdInviteAction(input: {
  token: string;
  displayName: string;
}): Promise<{
  ok?: boolean;
  alreadyMember?: boolean;
  householdId?: string;
  householdName?: string;
  error?: string;
}> {
  if (!isSupabaseConfigured()) {
    return { error: "מצב דמו מקומי — לא ניתן להצטרף לקישור הזמנה ללא חיבור ענן." };
  }

  const parsed = acceptInviteSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "פרטי ההצטרפות אינם תקינים.",
    };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user?.email) {
    return { error: "יש להתחבר עם חשבון Google לפני ההצטרפות לכספת." };
  }

  const service = createSupabaseServiceRoleClient();
  if (!service) {
    return {
      error:
        "קישורי הזמנה דורשים הגדרת מפתח שירות (SUPABASE_SERVICE_ROLE_KEY) בשרת.",
    };
  }

  const email = user.email.trim().toLowerCase();
  const tokenHash = hashInviteToken(parsed.data.token);

  // 1. Preferred path (Migration 009): atomic transactional invite redemption RPC
  const txRes = await service.rpc("redeem_household_invite_tx", {
    p_token_hash: tokenHash,
    p_user_id: user.id,
    p_email: email,
    p_display_name: parsed.data.displayName,
  });

  if (!txRes.error) {
    const row = (Array.isArray(txRes.data) ? txRes.data[0] : txRes.data) as {
      household_id?: string;
      household_name?: string;
      already_member?: boolean;
    } | null;

    if (row?.household_id) {
      await setActiveHouseholdCookie(row.household_id);
      revalidatePath("/");
      return {
        ok: true,
        alreadyMember: Boolean(row.already_member),
        householdId: row.household_id,
        householdName: row.household_name || "הכספת המשפחתית",
      };
    }
  } else {
    const errMsg = txRes.error.message ?? "";
    const isMissingRpc =
      txRes.error.code === "42883" ||
      errMsg.toLowerCase().includes("could not find the function") ||
      errMsg.toLowerCase().includes("redeem_household_invite_tx");

    if (!isMissingRpc) {
      if (errMsg.includes("INVITE_NOT_FOUND")) {
        return { error: "קישור ההזמנה אינו תקף או שבוטל על ידי מנהל המשפחה." };
      }
      if (errMsg.includes("INVITE_EXPIRED")) {
        return { error: "תוקף קישור ההזמנה פג. בקש ממנהל המשפחה ליצור קישור חדש." };
      }
      if (errMsg.includes("INVITE_EXHAUSTED")) {
        return { error: "קישור ההזמנה הגיע למגבלת השימושים. בקש קישור חדש." };
      }
      console.error("[acceptHouseholdInviteAction] Atomic RPC failed:", txRes.error);
      return { error: "לא הצלחנו להשלים את ההצטרפות לכספת. נסה שוב." };
    }
  }

  // 2. Pre-Migration 009 fallback
  const { data: invite, error: inviteErr } = await service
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
        name
      )
    `
    )
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (inviteErr || !invite) {
    return { error: "קישור ההזמנה אינו תקף או שבוטל על ידי מנהל המשפחה." };
  }

  if (new Date(invite.expires_at).getTime() <= Date.now()) {
    return { error: "תוקף קישור ההזמנה פג. בקש ממנהל המשפחה ליצור קישור חדש." };
  }

  if (invite.use_count >= invite.max_uses) {
    return { error: "קישור ההזמנה הגיע למגבלת השימושים. בקש קישור חדש." };
  }

  const household = Array.isArray(invite.households)
    ? invite.households[0]
    : invite.households;
  const householdName = household?.name || "הכספת המשפחתית";

  const { data: existingMember } = await service
    .from("family_members")
    .select("id")
    .eq("household_id", invite.household_id)
    .eq("email", email)
    .maybeSingle();

  if (existingMember) {
    await setActiveHouseholdCookie(invite.household_id);
    revalidatePath("/");
    return {
      ok: true,
      alreadyMember: true,
      householdId: invite.household_id,
      householdName,
    };
  }

  const { data: updatedInvite, error: claimErr } = await service
    .from("household_invites")
    .update({ use_count: invite.use_count + 1 })
    .eq("id", invite.id)
    .eq("use_count", invite.use_count)
    .lt("use_count", invite.max_uses)
    .select("id")
    .maybeSingle();

  if (claimErr || !updatedInvite) {
    return { error: "קישור ההזמנה כבר נוצל. בקש קישור חדש ממנהל המשפחה." };
  }

  const { error: insertErr } = await service.from("family_members").insert({
    household_id: invite.household_id,
    user_id: user.id,
    email,
    display_name: parsed.data.displayName,
    role: invite.role === "admin" ? "admin" : "member",
  });

  if (insertErr) {
    console.error("[acceptHouseholdInviteAction] Insert member failed:", insertErr);
    await service
      .from("household_invites")
      .update({ use_count: invite.use_count })
      .eq("id", invite.id);
    return { error: "לא הצלחנו להשלים את ההצטרפות לכספת. נסה שוב." };
  }

  await setActiveHouseholdCookie(invite.household_id);
  revalidatePath("/");
  return {
    ok: true,
    alreadyMember: false,
    householdId: invite.household_id,
    householdName,
  };
}

/**
 * Returns today's AI scan usage + storage consumption vs. quota for the active household.
 */
export async function getHouseholdUsageSummaryAction(): Promise<{
  aiUsedToday?: number;
  aiDailyLimit?: number;
  storageUsedBytes?: number;
  storageQuotaBytes?: number;
  error?: string;
}> {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status !== "authorized") {
    return { error: "נדרשת התחברות." };
  }

  const supabase = await createSupabaseServerClient();
  const snapshot = await getHouseholdUsageSnapshot(
    auth.member.householdId,
    supabase
  );
  return snapshot;
}

