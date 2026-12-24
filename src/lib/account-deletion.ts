import type { SupabaseClient } from "@supabase/supabase-js";

const VAULT_STORAGE_BUCKET = "vault-files";

export interface ExecuteAccountDeletionInput {
  adminClient: SupabaseClient;
  userId: string;
  normalizedEmail: string;
}

/**
 * Executes permanent self-service account deletion under the service-role client.
 *
 * Security invariant (Issue #55):
 * Every email lookup and delete uses exact `.eq()` matching on lowercase
 * `normalizedEmail` — NEVER SQL ILIKE, where `_` and `%` act as wildcards
 * and could delete another user's memberships/tokens (e.g. `a_b@` matching `acb@`).
 */
export async function executeAccountDeletion({
  adminClient,
  userId,
  normalizedEmail,
}: ExecuteAccountDeletionInput): Promise<{ ok?: boolean; error?: string }> {
  const exactEmail = normalizedEmail.trim().toLowerCase();

  // 1. Inspect every household membership belonging strictly to this exact email
  const { data: memberships, error: memErr } = await adminClient
    .from("family_members")
    .select("household_id, role")
    .eq("email", exactEmail);

  if (memErr) {
    console.error("[executeAccountDeletion] Failed reading memberships:", memErr);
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
      console.error("[executeAccountDeletion] Roster read failed:", rosterErr);
      return { error: "שגיאה בבדיקת חברי הכספת. נסה שוב." };
    }

    const others = (allMembers ?? []).filter(
      (m) => (m.email as string).trim().toLowerCase() !== exactEmail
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
      console.error("[executeAccountDeletion] Household delete failed:", delHhErr);
      return { error: "שגיאה במחיקת הכספת האישית. נסה שוב." };
    }

    const allPaths = Array.from(storagePaths);
    for (let i = 0; i < allPaths.length; i += 100) {
      const batch = allPaths.slice(i, i + 100);
      await adminClient.storage.from(VAULT_STORAGE_BUCKET).remove(batch);
    }
  }

  // 3. Remove memberships & personal credentials from shared households using exact `.eq()`
  if (sharedHouseholdsToLeave.length > 0) {
    await adminClient
      .from("push_subscriptions")
      .delete()
      .eq("member_email", exactEmail)
      .in("household_id", sharedHouseholdsToLeave);

    await adminClient
      .from("family_intake_tokens")
      .delete()
      .eq("member_email", exactEmail)
      .in("household_id", sharedHouseholdsToLeave);

    await adminClient
      .from("family_mcp_tokens")
      .delete()
      .eq("member_email", exactEmail)
      .in("household_id", sharedHouseholdsToLeave);

    const { error: leaveErr } = await adminClient
      .from("family_members")
      .delete()
      .eq("email", exactEmail)
      .in("household_id", sharedHouseholdsToLeave);

    if (leaveErr) {
      console.error("[executeAccountDeletion] Membership removal failed:", leaveErr);
      return { error: "שגיאה בהסרת החברות מהכספת המשותפת. נסה שוב." };
    }
  }

  // 4. Permanently delete the Supabase Auth user record
  const { error: authDelErr } = await adminClient.auth.admin.deleteUser(userId);
  if (authDelErr) {
    console.error("[executeAccountDeletion] Auth deleteUser failed:", authDelErr);
    return { error: "שגיאה במחיקת חשבון ההתחברות. נסה שוב." };
  }

  return { ok: true };
}
