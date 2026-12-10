-- ============================================================================
-- Family Vault PWA — Migration 007: Security, E2EE Atomicity & Quota Hardening
-- ============================================================================
-- Closes all critical multi-tenant & Zero-Knowledge E2EE gaps for mass adoption:
-- 1. `trg_cleanup_removed_member_resources`: Automatically purges a removed
--    member's `push_subscriptions` and `family_intake_tokens` on member delete.
-- 2. `trg_protect_household_system_columns`: Prevents non-service-role clients
--    from tampering with `storage_quota_bytes`, `wrapped_dek`, `encryption_mode`,
--    or `e2ee_*` columns directly via PostgREST (admins may still rename `name`).
-- 3. `enable_household_e2ee_tx`: Single-transaction atomic Standard -> E2EE
--    migration (locks household, verifies concurrent item count, updates items,
--    attachments, and household key bundle atomically).
-- 4. `set_household_wrapped_dek_if_null`: Safe one-time DEK initializer so
--    Option 1 envelope encryption works even without `service_role` key.
-- 5. `create_household_with_admin` cap: Limits each user to max 10 owned vaults.
-- 6. Real Storage quota enforcement: `get_storage_object_sizes`, real-size
--    `get_household_storage_usage`, quota check inside `can_upload_vault_object`,
--    and composite `(household_id, id)` FK integrity for `item_attachments`.
-- ============================================================================

-- 1. Automatically revoke Push Subscriptions & Intake Tokens when a member is removed
create or replace function public.cleanup_removed_member_resources()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if to_regclass('public.push_subscriptions') is not null then
    delete from public.push_subscriptions
    where household_id = old.household_id
      and lower(member_email) = lower(old.email);
  end if;

  if to_regclass('public.family_intake_tokens') is not null then
    delete from public.family_intake_tokens
    where household_id = old.household_id
      and lower(member_email) = lower(old.email);
  end if;

  return old;
end;
$$;

drop trigger if exists trg_cleanup_removed_member_resources on public.family_members;
create trigger trg_cleanup_removed_member_resources
  after delete on public.family_members
  for each row execute function public.cleanup_removed_member_resources();

-- 2. Protect system-managed columns on `public.households` against direct PostgREST edits
create or replace function public.protect_household_system_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() = 'service_role'
     or current_setting('app.allow_household_system_update', true) = '1' then
    return new;
  end if;

  if new.storage_quota_bytes is distinct from old.storage_quota_bytes
     or new.wrapped_dek is distinct from old.wrapped_dek
     or new.encryption_mode is distinct from old.encryption_mode
     or new.e2ee_salt is distinct from old.e2ee_salt
     or new.e2ee_wrapped_key_passphrase is distinct from old.e2ee_wrapped_key_passphrase
     or new.e2ee_wrapped_key_recovery is distinct from old.e2ee_wrapped_key_recovery
     or new.e2ee_key_verifier is distinct from old.e2ee_key_verifier
     or new.e2ee_public_key_jwk is distinct from old.e2ee_public_key_jwk
     or new.e2ee_wrapped_private_key is distinct from old.e2ee_wrapped_private_key
     or new.created_by_email is distinct from old.created_by_email then
    raise exception 'Direct modification of protected household security columns is forbidden';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_protect_household_system_columns on public.households;
create trigger trg_protect_household_system_columns
  before update on public.households
  for each row execute function public.protect_household_system_columns();

-- 3. Safe one-time Option 1 DEK initializer (callable by any verified member)
create or replace function public.set_household_wrapped_dek_if_null(
  p_household_id uuid,
  p_wrapped_dek text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing text;
begin
  if auth.role() <> 'service_role' and not public.is_household_member(p_household_id) then
    raise exception 'Access denied for household %', p_household_id;
  end if;

  if p_wrapped_dek is null or length(trim(p_wrapped_dek)) < 16 then
    raise exception 'Invalid wrapped DEK';
  end if;

  select wrapped_dek into v_existing
  from public.households
  where id = p_household_id
  for update;

  if v_existing is not null then
    return v_existing;
  end if;

  perform set_config('app.allow_household_system_update', '1', true);

  update public.households
  set wrapped_dek = p_wrapped_dek
  where id = p_household_id
    and wrapped_dek is null;

  return p_wrapped_dek;
end;
$$;

-- 4. Single-transaction atomic Standard -> Zero-Knowledge E2EE upgrade RPC
create or replace function public.enable_household_e2ee_tx(
  p_household_id uuid,
  p_salt text,
  p_wrapped_key_passphrase text,
  p_wrapped_key_recovery text,
  p_key_verifier text,
  p_public_key_jwk jsonb,
  p_wrapped_private_key text,
  p_items jsonb,
  p_attachments jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode text;
  v_db_item_count int;
  v_supplied_item_count int;
  v_item jsonb;
  v_att jsonb;
  v_updated_count int;
begin
  if auth.role() <> 'service_role' and not public.is_household_admin(p_household_id) then
    raise exception 'ADMIN_REQUIRED';
  end if;

  select encryption_mode into v_mode
  from public.households
  where id = p_household_id
  for update;

  if v_mode is null then
    raise exception 'HOUSEHOLD_NOT_FOUND';
  end if;

  if v_mode = 'e2ee' then
    raise exception 'ALREADY_E2EE';
  end if;

  -- Guard against concurrent item inserts/deletes during the client wizard
  select count(*) into v_db_item_count
  from public.vault_items
  where household_id = p_household_id;

  v_supplied_item_count := coalesce(jsonb_array_length(p_items), 0);
  if v_db_item_count <> v_supplied_item_count then
    raise exception 'CONCURRENT_ITEMS_CHANGED';
  end if;

  -- Update every vault_item atomically (verify each row belongs to this household)
  for v_item in
    select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
  loop
    update public.vault_items
    set
      title = 'פריט מוצפן',
      merchant_or_issuer = 'מוצפן מקצה לקצה',
      notes = null,
      tags = '{}',
      metadata = '{}'::jsonb,
      is_e2ee = true,
      e2ee_payload = v_item ->> 'e2eePayload',
      e2ee_sealed_key = null
    where id = (v_item ->> 'id')::uuid
      and household_id = p_household_id;

    get diagnostics v_updated_count = row_count;
    if v_updated_count <> 1 then
      raise exception 'CONCURRENT_ITEMS_CHANGED';
    end if;
  end loop;

  -- Update every migrated attachment pointer to its `.enc` Storage blob
  for v_att in
    select value from jsonb_array_elements(coalesce(p_attachments, '[]'::jsonb))
  loop
    update public.item_attachments
    set
      storage_path = v_att ->> 'newStoragePath',
      file_size_bytes = greatest(1, (v_att ->> 'fileSizeBytes')::bigint),
      is_encrypted = true,
      enc_iv = v_att ->> 'encIv',
      enc_sealed_key = null
    where id = (v_att ->> 'id')::uuid
      and item_id = (v_att ->> 'itemId')::uuid
      and household_id = p_household_id;

    get diagnostics v_updated_count = row_count;
    if v_updated_count <> 1 then
      raise exception 'ATTACHMENT_MIGRATION_MISMATCH';
    end if;
  end loop;

  -- Flip household encryption mode and persist key bundle atomically
  perform set_config('app.allow_household_system_update', '1', true);

  update public.households
  set
    encryption_mode = 'e2ee',
    e2ee_salt = p_salt,
    e2ee_wrapped_key_passphrase = p_wrapped_key_passphrase,
    e2ee_wrapped_key_recovery = p_wrapped_key_recovery,
    e2ee_key_verifier = p_key_verifier,
    e2ee_public_key_jwk = p_public_key_jwk,
    e2ee_wrapped_private_key = p_wrapped_private_key
  where id = p_household_id;

  return true;
end;
$$;

-- 5. Cap per-user household creation to prevent quota multiplication abuse (max 10)
create or replace function public.create_household_with_admin(
  p_name text,
  p_display_name text
)
returns table (household_id uuid, member_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_uid uuid;
  v_name text;
  v_display text;
  v_hid uuid;
  v_mid uuid;
  v_owned_count int;
begin
  v_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_uid := auth.uid();
  if v_email = '' or v_uid is null then
    raise exception 'Authentication required';
  end if;

  select count(*) into v_owned_count
  from public.households
  where lower(created_by_email) = v_email;

  if v_owned_count >= 10 then
    raise exception 'MAX_HOUSEHOLDS_REACHED';
  end if;

  v_name := left(trim(coalesce(p_name, '')), 80);
  if v_name = '' then
    v_name := 'הכספת המשפחתית';
  end if;

  v_display := left(trim(coalesce(p_display_name, '')), 60);
  if v_display = '' then
    v_display := split_part(v_email, '@', 1);
  end if;

  insert into public.households (name, created_by_email)
  values (v_name, v_email)
  returning id into v_hid;

  insert into public.family_members (household_id, user_id, email, display_name, role)
  values (v_hid, v_uid, v_email, v_display, 'admin')
  returning id into v_mid;

  return query select v_hid, v_mid;
end;
$$;

-- 6. Server-Verified Storage Object Sizes & Quota-Enforced Storage Upload Policy
create or replace function public.get_storage_object_sizes(
  p_household_id uuid,
  p_paths text[]
)
returns table (
  object_name text,
  size_bytes bigint
)
language plpgsql
stable
security definer
set search_path = public, storage
as $$
begin
  if auth.role() <> 'service_role' and not public.is_household_member(p_household_id) then
    raise exception 'Access denied for household %', p_household_id;
  end if;

  return query
  select
    o.name::text as object_name,
    coalesce((o.metadata ->> 'size')::bigint, 0)::bigint as size_bytes
  from storage.objects o
  where o.bucket_id = 'vault-files'
    and o.name = any(coalesce(p_paths, '{}'::text[]))
    and o.name like (p_household_id::text || '/%');
end;
$$;

create or replace function public.get_household_storage_usage(
  p_household_id uuid
)
returns table (
  used_bytes bigint,
  quota_bytes bigint
)
language plpgsql
stable
security definer
set search_path = public, storage
as $$
declare
  v_att_used bigint;
  v_obj_used bigint;
  v_quota bigint;
begin
  if auth.role() <> 'service_role' and not public.is_household_member(p_household_id) then
    raise exception 'Access denied for household %', p_household_id;
  end if;

  select coalesce(sum(file_size_bytes), 0)::bigint
    into v_att_used
  from public.item_attachments
  where household_id = p_household_id;

  select coalesce(sum(coalesce((o.metadata ->> 'size')::bigint, 0)), 0)::bigint
    into v_obj_used
  from storage.objects o
  where o.bucket_id = 'vault-files'
    and o.name like (p_household_id::text || '/%')
    and o.name not like (p_household_id::text || '/_scan-tmp/%');

  select coalesce(storage_quota_bytes, 262144000)::bigint
    into v_quota
  from public.households
  where id = p_household_id;

  return query select greatest(coalesce(v_att_used, 0), coalesce(v_obj_used, 0)), coalesce(v_quota, 262144000);
end;
$$;

-- Enforce household quota directly at Storage INSERT time (with allowance for `_scan-tmp` staging)
create or replace function public.can_upload_vault_object(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, storage
as $$
declare
  first_segment text;
  v_hid uuid;
  v_used bigint;
  v_quota bigint;
begin
  first_segment := split_part(coalesce(object_name, ''), '/', 1);
  if first_segment !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  v_hid := first_segment::uuid;
  if not public.is_household_member(v_hid) then
    return false;
  end if;

  -- Allow temporary staged scans to upload (cleaned immediately after scan or by cron)
  if split_part(object_name, '/', 2) = '_scan-tmp' then
    return true;
  end if;

  select u.used_bytes, u.quota_bytes
    into v_used, v_quota
  from public.get_household_storage_usage(v_hid) u;

  -- Block new uploads once household has already reached its configured quota
  return coalesce(v_used, 0) < coalesce(v_quota, 262144000);
end;
$$;

-- 7. Composite `(household_id, id)` unique constraint for cross-tenant FK safety
create unique index if not exists idx_vault_items_household_id_id
  on public.vault_items (household_id, id);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'item_attachments_household_item_fkey'
      and conrelid = 'public.item_attachments'::regclass
  ) then
    alter table public.item_attachments
      add constraint item_attachments_household_item_fkey
      foreign key (household_id, item_id)
      references public.vault_items (household_id, id)
      on delete cascade;
  end if;
end $$;

-- Drop the redundant single-column FK (`item_id -> vault_items.id`) now that
-- the stronger composite FK `(household_id, item_id) -> vault_items(household_id, id)`
-- exists, preventing PostgREST PGRST201 ("more than one relationship was found").
alter table public.item_attachments
  drop constraint if exists item_attachments_item_id_fkey;

notify pgrst, 'reload schema';
