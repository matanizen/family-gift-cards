-- ============================================================================
-- Family Vault PWA — Migration 005: Multi-Household Isolation & Dual Encryption
-- ============================================================================
-- Safely upgrades an existing single-family deployment OR initializes a fresh
-- multi-tenant SaaS database where every family has an isolated household vault.
--
-- Key security guarantees:
-- 1. Zero-downtime backfill: any pre-existing family_members / vault_items /
--    attachments / push_subscriptions / intake_tokens are automatically grouped
--    into one initial household with zero data loss.
-- 2. Strict PostgreSQL RLS: every table policy enforces
--    `public.is_household_member(household_id)` or `is_household_admin(...)`.
-- 3. Folder-isolated Private Storage: `vault-files/{household_id}/{item_id}/...`
--    enforced at the Supabase Storage RLS layer, with safe legacy fallback for
--    pre-V3 files belonging strictly to the user's household.
-- 4. Dual-layer crypto columns: `wrapped_dek` (Option 1 default AES-256-GCM
--    envelope encryption) + `e2ee_*` columns (Option 2 opt-in Zero-Knowledge).
-- ============================================================================

-- 1. Households (Tenants / Family Vaults)
create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'הכספת המשפחתית',
  encryption_mode text not null default 'standard'
    check (encryption_mode in ('standard', 'e2ee')),
  -- Option 1: Per-household AES-256 DEK wrapped by external VAULT_MASTER_KEY
  wrapped_dek text,
  -- Option 2 (Opt-In Zero-Knowledge E2EE): Client-only key material
  e2ee_salt text,
  e2ee_wrapped_key_passphrase text,
  e2ee_wrapped_key_recovery text,
  e2ee_key_verifier text,
  e2ee_public_key_jwk jsonb,
  e2ee_wrapped_private_key text,
  -- Per-household storage quota (default 250 MB)
  storage_quota_bytes bigint not null default 262144000
    check (storage_quota_bytes > 0),
  created_by_email text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_households_updated_at on public.households;
create trigger trg_households_updated_at
  before update on public.households
  for each row execute function public.set_updated_at();

-- 2. Household Invite Links (for Phase 5B 1-Tap WhatsApp / Link Invites)
create table if not exists public.household_invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  token_hash text not null unique,
  role text not null default 'member' check (role in ('admin', 'member')),
  created_by_email text not null,
  expires_at timestamptz not null,
  max_uses int not null default 5 check (max_uses > 0),
  use_count int not null default 0 check (use_count >= 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_household_invites_household_id
  on public.household_invites (household_id);

-- 3. Per-Household Daily AI Usage Counter (for Phase 5D Rate Limiting)
create table if not exists public.household_daily_usage (
  household_id uuid not null references public.households (id) on delete cascade,
  usage_date date not null,
  ai_scans_count int not null default 0 check (ai_scans_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (household_id, usage_date)
);

-- 4. Add `household_id` and crypto columns to existing tables (nullable first for safe backfill)
alter table public.family_members
  add column if not exists household_id uuid references public.households (id) on delete cascade,
  add column if not exists user_id uuid;

alter table public.vault_items
  add column if not exists household_id uuid references public.households (id) on delete cascade,
  add column if not exists is_e2ee boolean not null default false,
  add column if not exists e2ee_payload text,
  add column if not exists e2ee_sealed_key text;

alter table public.item_attachments
  add column if not exists household_id uuid references public.households (id) on delete cascade,
  add column if not exists is_encrypted boolean not null default false,
  add column if not exists enc_iv text,
  add column if not exists enc_sealed_key text;

do $$
begin
  if to_regclass('public.push_subscriptions') is not null then
    alter table public.push_subscriptions
      add column if not exists household_id uuid references public.households (id) on delete cascade;
  end if;

  if to_regclass('public.family_intake_tokens') is not null then
    alter table public.family_intake_tokens
      add column if not exists household_id uuid references public.households (id) on delete cascade;
  end if;
end $$;

-- 5. Zero-Downtime Automatic Backfill for Existing Single-Family Data
do $$
declare
  default_hid uuid;
  founder_email text;
  needs_backfill boolean := false;
begin
  select exists (
    select 1 from public.family_members where household_id is null
    union all
    select 1 from public.vault_items where household_id is null
    union all
    select 1 from public.item_attachments where household_id is null
  ) into needs_backfill;

  if not needs_backfill and to_regclass('public.push_subscriptions') is not null then
    execute 'select exists (select 1 from public.push_subscriptions where household_id is null)'
      into needs_backfill;
  end if;

  if not needs_backfill and to_regclass('public.family_intake_tokens') is not null then
    execute 'select exists (select 1 from public.family_intake_tokens where household_id is null)'
      into needs_backfill;
  end if;

  if needs_backfill then
    select id into default_hid
    from public.households
    order by created_at asc
    limit 1;

    if default_hid is null then
      select email into founder_email
      from public.family_members
      order by (case when role = 'admin' then 0 else 1 end), created_at asc
      limit 1;

      insert into public.households (name, created_by_email)
      values ('הכספת המשפחתית', coalesce(founder_email, 'admin@family-vault.local'))
      returning id into default_hid;
    end if;

    update public.family_members
    set household_id = default_hid
    where household_id is null;

    update public.vault_items
    set household_id = default_hid
    where household_id is null;

    update public.item_attachments a
    set household_id = coalesce(
      (select v.household_id from public.vault_items v where v.id = a.item_id),
      default_hid
    )
    where a.household_id is null;

    if to_regclass('public.push_subscriptions') is not null then
      execute $sql$
        update public.push_subscriptions p
        set household_id = coalesce(
          (select m.household_id from public.family_members m where m.email = lower(p.member_email) limit 1),
          $1
        )
        where p.household_id is null
      $sql$ using default_hid;
    end if;

    if to_regclass('public.family_intake_tokens') is not null then
      execute $sql$
        update public.family_intake_tokens t
        set household_id = coalesce(
          (select m.household_id from public.family_members m where m.email = lower(t.member_email) limit 1),
          $1
        )
        where t.household_id is null
      $sql$ using default_hid;
    end if;
  end if;
end $$;

-- 6. Enforce NOT NULL & Multi-Household Uniqueness Constraints
alter table public.family_members
  alter column household_id set not null;

-- Allow one Google email to belong to multiple family vaults (e.g. own family + parents)
alter table public.family_members
  drop constraint if exists family_members_email_key;

create unique index if not exists idx_family_members_household_email
  on public.family_members (household_id, email);

create index if not exists idx_family_members_email
  on public.family_members (email);

alter table public.vault_items
  alter column household_id set not null;

create index if not exists idx_vault_items_household_created_at
  on public.vault_items (household_id, created_at desc);

create index if not exists idx_vault_items_household_status_expires
  on public.vault_items (household_id, status, expires_at);

alter table public.item_attachments
  alter column household_id set not null;

create index if not exists idx_item_attachments_household_item
  on public.item_attachments (household_id, item_id);

do $$
begin
  if to_regclass('public.push_subscriptions') is not null then
    alter table public.push_subscriptions
      alter column household_id set not null;
    alter table public.push_subscriptions
      drop constraint if exists push_subscriptions_endpoint_key;
    create unique index if not exists idx_push_subscriptions_household_endpoint
      on public.push_subscriptions (household_id, endpoint);
    create index if not exists idx_push_subscriptions_household
      on public.push_subscriptions (household_id, member_email);
  end if;

  if to_regclass('public.family_intake_tokens') is not null then
    alter table public.family_intake_tokens
      alter column household_id set not null;
    create index if not exists idx_family_intake_tokens_household
      on public.family_intake_tokens (household_id, member_email);
  end if;
end $$;

-- 7. Tenant-Scoped Security Helper Functions (SECURITY DEFINER, locked search_path)
create or replace function public.is_household_member(target_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.family_members
    where household_id = target_household_id
      and (
        email = lower(coalesce(auth.jwt() ->> 'email', ''))
        or (user_id is not null and user_id = auth.uid())
      )
  );
$$;

create or replace function public.is_household_admin(target_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.family_members
    where household_id = target_household_id
      and role = 'admin'
      and (
        email = lower(coalesce(auth.jwt() ->> 'email', ''))
        or (user_id is not null and user_id = auth.uid())
      )
  );
$$;

-- Storage path authorization:
-- 1) Standard V3 path: `{household_id}/{item_id_or__scan-tmp}/{file}` -> checks folder 1 UUID
-- 2) Legacy pre-V3 path: `{item_id}/{file}` -> checks item_attachments row owned by user's household
create or replace function public.can_access_vault_object(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  first_segment text;
  candidate_uuid uuid;
begin
  first_segment := split_part(coalesce(object_name, ''), '/', 1);
  if first_segment = '' then
    return false;
  end if;

  -- Check if first folder segment is a UUID
  if first_segment ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    candidate_uuid := first_segment::uuid;
    -- Fast path: V3 folder-scoped household path `{household_id}/...`
    if public.is_household_member(candidate_uuid) then
      return true;
    end if;
  end if;

  -- Legacy read/delete fallback: existing pre-V3 attachment owned by the user's household
  return exists (
    select 1
    from public.item_attachments ia
    where ia.storage_path = object_name
      and public.is_household_member(ia.household_id)
  );
end;
$$;

-- Strict Storage INSERT authorization: requires V3 `{household_id}/...` prefix
create or replace function public.can_upload_vault_object(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  first_segment text;
begin
  first_segment := split_part(coalesce(object_name, ''), '/', 1);
  if first_segment !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return public.is_household_member(first_segment::uuid);
end;
$$;

-- Atomic household creation RPC for Phase 5B self-serve onboarding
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
begin
  v_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_uid := auth.uid();
  if v_email = '' or v_uid is null then
    raise exception 'Authentication required';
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

-- 8. Enable & Lock Down Row-Level Security Across ALL Tables
alter table public.households enable row level security;
alter table public.household_invites enable row level security;
alter table public.household_daily_usage enable row level security;
alter table public.family_members enable row level security;
alter table public.vault_items enable row level security;
alter table public.item_attachments enable row level security;

-- `households` policies
drop policy if exists "Household members can read own households" on public.households;
create policy "Household members can read own households"
  on public.households
  for select
  to authenticated
  using (public.is_household_member(id));

drop policy if exists "Household admins can update own household" on public.households;
create policy "Household admins can update own household"
  on public.households
  for update
  to authenticated
  using (public.is_household_admin(id))
  with check (public.is_household_admin(id));

drop policy if exists "Household admins can delete own household" on public.households;
create policy "Household admins can delete own household"
  on public.households
  for delete
  to authenticated
  using (public.is_household_admin(id));

-- `household_invites` policies
drop policy if exists "Household admins can manage invites" on public.household_invites;
create policy "Household admins can manage invites"
  on public.household_invites
  for all
  to authenticated
  using (public.is_household_admin(household_id))
  with check (public.is_household_admin(household_id));

-- `household_daily_usage` policies
drop policy if exists "Household members can view own daily usage" on public.household_daily_usage;
create policy "Household members can view own daily usage"
  on public.household_daily_usage
  for select
  to authenticated
  using (public.is_household_member(household_id));

-- `family_members` policies (replace old global single-family policies)
drop policy if exists "Family members can read allowlist" on public.family_members;
drop policy if exists "Admins can insert family members" on public.family_members;
drop policy if exists "Admins can update family members" on public.family_members;
drop policy if exists "Admins can delete family members" on public.family_members;
drop policy if exists "Household members can read household members" on public.family_members;
drop policy if exists "Household admins can insert members" on public.family_members;
drop policy if exists "Household admins can update members" on public.family_members;
drop policy if exists "Household admins can delete members" on public.family_members;

create policy "Household members can read household members"
  on public.family_members
  for select
  to authenticated
  using (public.is_household_member(household_id));

create policy "Household admins can insert members"
  on public.family_members
  for insert
  to authenticated
  with check (public.is_household_admin(household_id));

create policy "Household admins can update members"
  on public.family_members
  for update
  to authenticated
  using (public.is_household_admin(household_id))
  with check (public.is_household_admin(household_id));

create policy "Household admins can delete members"
  on public.family_members
  for delete
  to authenticated
  using (
    public.is_household_admin(household_id)
    or email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

-- `vault_items` policies
drop policy if exists "Family members have full access to vault_items" on public.vault_items;
drop policy if exists "Household members have full access to own vault_items" on public.vault_items;
create policy "Household members have full access to own vault_items"
  on public.vault_items
  for all
  to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

-- `item_attachments` policies
drop policy if exists "Family members have full access to item_attachments" on public.item_attachments;
drop policy if exists "Household members have full access to own item_attachments" on public.item_attachments;
create policy "Household members have full access to own item_attachments"
  on public.item_attachments
  for all
  to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

-- `push_subscriptions` & `family_intake_tokens` policies
do $$
begin
  if to_regclass('public.push_subscriptions') is not null then
    drop policy if exists "Family members can manage push subscriptions" on public.push_subscriptions;
    drop policy if exists "Household members manage own push subscriptions" on public.push_subscriptions;
    create policy "Household members manage own push subscriptions"
      on public.push_subscriptions
      for all
      to authenticated
      using (
        public.is_household_member(household_id)
        and lower(member_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      )
      with check (
        public.is_household_member(household_id)
        and lower(member_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      );
  end if;

  if to_regclass('public.family_intake_tokens') is not null then
    drop policy if exists "Family members manage own intake tokens" on public.family_intake_tokens;
    drop policy if exists "Household members manage own intake tokens" on public.family_intake_tokens;
    create policy "Household members manage own intake tokens"
      on public.family_intake_tokens
      for all
      to authenticated
      using (
        public.is_household_member(household_id)
        and lower(member_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      )
      with check (
        public.is_household_member(household_id)
        and lower(member_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      );
  end if;
end $$;

-- 9. Folder-Scoped Private Storage Policies + Support for Encrypted `.enc` Blobs
update storage.buckets
set
  public = false,
  file_size_limit = 52428800,
  allowed_mime_types = array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
    'application/pdf',
    'application/octet-stream'
  ]
where id = 'vault-files';

drop policy if exists "Family members can read vault files" on storage.objects;
drop policy if exists "Family members can upload vault files" on storage.objects;
drop policy if exists "Family members can delete vault files" on storage.objects;
drop policy if exists "Household members can read own vault files" on storage.objects;
drop policy if exists "Household members can upload own vault files" on storage.objects;
drop policy if exists "Household members can delete own vault files" on storage.objects;

create policy "Household members can read own vault files"
  on storage.objects
  for select
  to authenticated
  using (bucket_id = 'vault-files' and public.can_access_vault_object(name));

create policy "Household members can upload own vault files"
  on storage.objects
  for insert
  to authenticated
  with check (bucket_id = 'vault-files' and public.can_upload_vault_object(name));

create policy "Household members can delete own vault files"
  on storage.objects
  for delete
  to authenticated
  using (bucket_id = 'vault-files' and public.can_access_vault_object(name));
