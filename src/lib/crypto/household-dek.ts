import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  generateWrappedHouseholdDek,
  getMasterKey,
  unwrapHouseholdDek,
} from "@/lib/crypto/envelope";
import { getSupabaseConfig } from "@/lib/supabase/config";

function createServiceRoleClient(): SupabaseClient | null {
  const config = getSupabaseConfig();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!config.url || !serviceKey) return null;
  return createClient(config.url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Resolves a household's 32-byte AES-256 Data Encryption Key (DEK) for
 * Option 1 Envelope Encryption.
 *
 * - If `VAULT_MASTER_KEY` is not set in env, returns `null` (plaintext fallback).
 * - If `wrappedDek` already exists on the household row, unwraps & returns it.
 * - If `wrappedDek` is null (e.g., first write after configuring VAULT_MASTER_KEY
 *   on a migrated household), lazily provisions and persists a new wrapped DEK
 *   race-safely via Migration 007's `set_household_wrapped_dek_if_null` RPC
 *   (falling back to service-role update if 007 hasn't been applied yet).
 */
export async function resolveHouseholdDek(params: {
  householdId: string;
  wrappedDek: string | null | undefined;
  supabase?: SupabaseClient;
  createIfMissing?: boolean;
}): Promise<Buffer | null> {
  const masterKey = getMasterKey();
  if (!masterKey) return null;

  const { householdId, wrappedDek, supabase, createIfMissing = false } = params;

  if (wrappedDek) {
    try {
      return unwrapHouseholdDek(wrappedDek, householdId, masterKey);
    } catch (err) {
      console.error(
        `[household-dek] Failed to unwrap DEK for household ${householdId}:`,
        err instanceof Error ? err.message : err
      );
      return null;
    }
  }

  if (!createIfMissing) return null;

  const { dek, wrappedDek: freshWrapped } = generateWrappedHouseholdDek(
    householdId,
    masterKey
  );

  // Prefer Service Role client, falling back to authenticated user client
  const writer = createServiceRoleClient() ?? supabase;
  if (!writer) return null;

  // 1. Preferred path (Migration 007): SECURITY DEFINER RPC works for all household
  //    members even without service_role and respects `trg_protect_household_system_columns`.
  const rpcRes = await writer.rpc("set_household_wrapped_dek_if_null", {
    p_household_id: householdId,
    p_wrapped_dek: freshWrapped,
  });

  if (!rpcRes.error && typeof rpcRes.data === "string" && rpcRes.data) {
    if (rpcRes.data === freshWrapped) {
      return dek;
    }
    try {
      return unwrapHouseholdDek(rpcRes.data, householdId, masterKey);
    } catch {
      return null;
    }
  }

  // 2. Pre-Migration 007 fallback (service_role or admin client)
  const { data: updated, error: updateErr } = await writer
    .from("households")
    .update({ wrapped_dek: freshWrapped })
    .eq("id", householdId)
    .is("wrapped_dek", null)
    .select("wrapped_dek")
    .maybeSingle();

  if (!updateErr && updated?.wrapped_dek) {
    return dek;
  }

  // Another concurrent request may have provisioned wrapped_dek first — re-read it
  const { data: currentRow } = await writer
    .from("households")
    .select("wrapped_dek")
    .eq("id", householdId)
    .maybeSingle();

  if (currentRow?.wrapped_dek && typeof currentRow.wrapped_dek === "string") {
    try {
      return unwrapHouseholdDek(currentRow.wrapped_dek, householdId, masterKey);
    } catch {
      return null;
    }
  }

  return null;
}
