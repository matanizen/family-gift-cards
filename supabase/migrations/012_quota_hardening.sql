-- ============================================================================
-- Family Vault PWA — Migration 012: Quota & Abuse Hardening (Issue #58)
-- ============================================================================
-- Closes quota bypass vectors across Storage and AI scanning (including direct
-- PostgREST / Storage API callers):
-- 1. Hard Storage INSERT RLS gate (`can_upload_vault_object(name, incoming_bytes)`):
--    `volatile` + `pg_advisory_xact_lock` per household so parallel direct API
--    uploads serialize cleanly under READ COMMITTED and check `used + incoming <= quota`
--    (vault) and `tmp_count + 1 <= 5 and tmp_bytes + incoming <= 60 MB` (`_scan-tmp`).
-- 2. `storage_upload_reservations` + `reserve_household_storage` RPC with
--    `FOR UPDATE` household row locking AND per-member active reservation caps
--    (preventing a single member from hoarding reservations to DoS other members).
-- 3. `user_ai_usage_daily` (keyed by email — survives vault delete/recreate!)
--    + `global_ai_usage_daily` (operator-wide daily budget cap) + atomic
--    `consume_ai_scan_quota_v2` RPC restricted strictly to `service_role`
--    (revoked from `authenticated` so no user JWT can burn global/future budgets).
-- 4. Transaction-scoped `pg_advisory_xact_lock` in `create_household_with_admin`
--    so concurrent requests cannot bypass the 10-household-per-user cap.
-- ============================================================================

-- 1. Per-User & Global Daily AI Usage Tables (NOT cascaded on household delete!)
create table if not exists public.user_ai_usage_daily (
  member_email text not null,
  usage_date date not null,
  ai_scans_count int not null default 0 check (ai_scans_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (member_email, usage_date),
  constraint chk_user_ai_usage_email_lower check (member_email = lower(trim(member_email)))
);

alter table public.user_ai_usage_daily enable row level security;

create table if not exists public.global_ai_usage_daily (
  usage_date date primary key,
  ai_scans_count int not null default 0 check (ai_scans_count >= 0),
  updated_at timestamptz not null default now()
);

alter table public.global_ai_usage_daily enable row level security;

-- 2. Short-Lived Storage Upload Reservations (early friendly check + /api/intake serialization)
create table if not exists public.storage_upload_reservations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  member_email text not null,
  bucket_scope text not null check (bucket_scope in ('vault', 'scan_tmp')),
  bytes_reserved bigint not null check (bytes_reserved > 0),
  object_count int not null default 1 check (object_count > 0),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  created_at timestamptz not null default now()
);

create index if not exists idx_storage_upload_reservations_lookup
  on public.storage_upload_reservations (household_id, bucket_scope, expires_at);

alter table public.storage_upload_reservations enable row level security;

-- 3. Atomic Multi-Tier AI Scan Quota RPC (service_role ONLY — blocks PostgREST budget DoS!)
create or replace function public.consume_ai_scan_quota_v2(
  p_household_id uuid,
  p_member_email text,
  p_household_limit int default 20,
  p_user_limit int default 20,
  p_global_limit int default 500,
  p_cost_units int default 1,
  p_usage_date date default (now() at time zone 'Asia/Jerusalem')::date
)
returns table (
  allowed boolean,
  blocked_scope text,
  used_count int,
  limit_value int
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_cost int := greatest(1, least(coalesce(p_cost_units, 1), 10));
  v_hh_limit int := greatest(1, least(coalesce(p_household_limit, 20), 10000));
  v_user_limit int := greatest(1, least(coalesce(p_user_limit, 20), 10000));
  v_global_limit int := greatest(1, least(coalesce(p_global_limit, 500), 1000000));
  v_global_used int := 0;
  v_user_used int := 0;
  v_hh_used int := 0;
begin
  -- Strictly server-only (`service_role`) so no client JWT can pass forged
  -- limits, cost units, or future usage dates to DoS the global budget.
  if auth.role() <> 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED';
  end if;

  v_email := lower(trim(coalesce(p_member_email, '')));
  if v_email = '' then
    raise exception 'VALID_MEMBER_EMAIL_REQUIRED';
  end if;

  -- Acquire deterministic advisory locks in fixed order (global -> user -> household)
  -- to guarantee atomic all-or-nothing multi-tier accounting with zero deadlocks.
  perform pg_advisory_xact_lock(hashtext('ai_quota_global:' || p_usage_date::text));
  perform pg_advisory_xact_lock(hashtext('ai_quota_user:' || v_email || ':' || p_usage_date::text));
  perform pg_advisory_xact_lock(hashtext('ai_quota_hh:' || p_household_id::text || ':' || p_usage_date::text));

  select coalesce(ai_scans_count, 0)
    into v_global_used
  from public.global_ai_usage_daily
  where usage_date = p_usage_date;

  if coalesce(v_global_used, 0) + v_cost > v_global_limit then
    return query select false, 'global'::text, coalesce(v_global_used, 0), v_global_limit;
    return;
  end if;

  select coalesce(ai_scans_count, 0)
    into v_user_used
  from public.user_ai_usage_daily
  where member_email = v_email
    and usage_date = p_usage_date;

  if coalesce(v_user_used, 0) + v_cost > v_user_limit then
    return query select false, 'user'::text, coalesce(v_user_used, 0), v_user_limit;
    return;
  end if;

  select coalesce(ai_scans_count, 0)
    into v_hh_used
  from public.household_daily_usage
  where household_id = p_household_id
    and usage_date = p_usage_date;

  if coalesce(v_hh_used, 0) + v_cost > v_hh_limit then
    return query select false, 'household'::text, coalesce(v_hh_used, 0), v_hh_limit;
    return;
  end if;

  -- All three tiers allow this cost; commit increments atomically together
  insert into public.global_ai_usage_daily (usage_date, ai_scans_count, updated_at)
  values (p_usage_date, v_cost, now())
  on conflict (usage_date) do update
    set ai_scans_count = public.global_ai_usage_daily.ai_scans_count + v_cost,
        updated_at = now();

  insert into public.user_ai_usage_daily (member_email, usage_date, ai_scans_count, updated_at)
  values (v_email, p_usage_date, v_cost, now())
  on conflict (member_email, usage_date) do update
    set ai_scans_count = public.user_ai_usage_daily.ai_scans_count + v_cost,
        updated_at = now();

  insert into public.household_daily_usage (household_id, usage_date, ai_scans_count, updated_at)
  values (p_household_id, p_usage_date, v_cost, now())
  on conflict (household_id, usage_date) do update
    set ai_scans_count = public.household_daily_usage.ai_scans_count + v_cost,
        updated_at = now()
  returning ai_scans_count into v_hh_used;

  return query select true, 'ok'::text, coalesce(v_hh_used, v_cost), v_hh_limit;
end;
$$;

revoke all on function public.consume_ai_scan_quota_v2(uuid, text, int, int, int, int, date) from public;
revoke all on function public.consume_ai_scan_quota_v2(uuid, text, int, int, int, int, date) from authenticated;
grant execute on function public.consume_ai_scan_quota_v2(uuid, text, int, int, int, int, date) to service_role;

-- 4. Atomic Storage Reservation & Release RPCs (`FOR UPDATE` + per-member active cap)
create or replace function public.reserve_household_storage(
  p_household_id uuid,
  p_bytes bigint,
  p_object_count int default 1,
  p_scope text default 'vault'
)
returns table (
  allowed boolean,
  reservation_id uuid,
  used_bytes bigint,
  quota_bytes bigint,
  used_objects int,
  max_objects int,
  reason text
)
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  v_email text;
  v_scope text := case when p_scope = 'scan_tmp' then 'scan_tmp' else 'vault' end;
  v_bytes bigint := greatest(1, least(coalesce(p_bytes, 0), 367001600)); -- cap single reservation at 350 MB
  v_count int := greatest(1, least(coalesce(p_object_count, 1), 20));
  v_quota bigint;
  v_used bigint := 0;
  v_reserved_bytes bigint := 0;
  v_reserved_objects int := 0;
  v_member_active_reservations int := 0;
  v_member_max_reservations int := case when p_scope = 'scan_tmp' then 2 else 3 end;
  v_tmp_bytes bigint := 0;
  v_tmp_objects int := 0;
  v_scan_tmp_quota_bytes constant bigint := 62914560; -- 60 MB hard ceiling for _scan-tmp
  v_scan_tmp_max_objects constant int := 5;           -- Max 5 staged files per household
  v_res_id uuid;
begin
  if auth.role() <> 'service_role' then
    if not public.is_household_member(p_household_id) then
      raise exception 'Access denied for household %', p_household_id;
    end if;
    v_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  else
    v_email := 'service_role';
  end if;

  -- Serialize all reservations for this household so parallel uploads cannot overshoot
  select coalesce(h.storage_quota_bytes, 262144000)::bigint
    into v_quota
  from public.households h
  where h.id = p_household_id
  for update;

  if not found then
    raise exception 'HOUSEHOLD_NOT_FOUND';
  end if;

  -- Evict stale/abandoned reservations
  delete from public.storage_upload_reservations
  where household_id = p_household_id
    and expires_at <= now();

  -- Prevent a single authenticated member from hoarding reservations to DoS other members
  if auth.role() <> 'service_role' then
    select count(*)::int
      into v_member_active_reservations
    from public.storage_upload_reservations r
    where r.household_id = p_household_id
      and r.member_email = v_email
      and r.bucket_scope = v_scope
      and r.expires_at > now();

    if v_member_active_reservations >= v_member_max_reservations then
      return query select
        false,
        null::uuid,
        0::bigint,
        case when v_scope = 'scan_tmp' then v_scan_tmp_quota_bytes else v_quota end,
        v_member_active_reservations,
        v_member_max_reservations,
        'MEMBER_RESERVATION_LIMIT'::text;
      return;
    end if;
  end if;

  select
    coalesce(sum(r.bytes_reserved), 0)::bigint,
    coalesce(sum(r.object_count), 0)::int
    into v_reserved_bytes, v_reserved_objects
  from public.storage_upload_reservations r
  where r.household_id = p_household_id
    and r.bucket_scope = v_scope
    and r.expires_at > now();

  if v_scope = 'scan_tmp' then
    select
      coalesce(sum(coalesce((o.metadata ->> 'size')::bigint, 0)), 0)::bigint,
      count(*)::int
      into v_tmp_bytes, v_tmp_objects
    from storage.objects o
    where o.bucket_id = 'vault-files'
      and o.name like (p_household_id::text || '/_scan-tmp/%');

    if (v_tmp_objects + v_reserved_objects + v_count) > v_scan_tmp_max_objects then
      return query select
        false,
        null::uuid,
        (v_tmp_bytes + v_reserved_bytes)::bigint,
        v_scan_tmp_quota_bytes,
        (v_tmp_objects + v_reserved_objects)::int,
        v_scan_tmp_max_objects,
        'SCAN_TMP_COUNT_LIMIT'::text;
      return;
    end if;

    if (v_tmp_bytes + v_reserved_bytes + v_bytes) > v_scan_tmp_quota_bytes then
      return query select
        false,
        null::uuid,
        (v_tmp_bytes + v_reserved_bytes)::bigint,
        v_scan_tmp_quota_bytes,
        (v_tmp_objects + v_reserved_objects)::int,
        v_scan_tmp_max_objects,
        'SCAN_TMP_BYTES_LIMIT'::text;
      return;
    end if;

    insert into public.storage_upload_reservations (
      household_id,
      member_email,
      bucket_scope,
      bytes_reserved,
      object_count
    )
    values (p_household_id, v_email, 'scan_tmp', v_bytes, v_count)
    returning id into v_res_id;

    return query select
      true,
      v_res_id,
      (v_tmp_bytes + v_reserved_bytes + v_bytes)::bigint,
      v_scan_tmp_quota_bytes,
      (v_tmp_objects + v_reserved_objects + v_count)::int,
      v_scan_tmp_max_objects,
      'OK'::text;
    return;
  end if;

  -- Normal vault upload scope: enforce used + active_reservations + incoming <= quota
  select u.used_bytes, u.quota_bytes
    into v_used, v_quota
  from public.get_household_storage_usage(p_household_id) u;

  if (coalesce(v_used, 0) + v_reserved_bytes + v_bytes) > coalesce(v_quota, 262144000) then
    return query select
      false,
      null::uuid,
      (coalesce(v_used, 0) + v_reserved_bytes)::bigint,
      coalesce(v_quota, 262144000)::bigint,
      v_reserved_objects,
      0,
      'VAULT_QUOTA_EXCEEDED'::text;
    return;
  end if;

  insert into public.storage_upload_reservations (
    household_id,
    member_email,
    bucket_scope,
    bytes_reserved,
    object_count
  )
  values (p_household_id, v_email, 'vault', v_bytes, v_count)
  returning id into v_res_id;

  return query select
    true,
    v_res_id,
    (coalesce(v_used, 0) + v_reserved_bytes + v_bytes)::bigint,
    coalesce(v_quota, 262144000)::bigint,
    (v_reserved_objects + v_count)::int,
    0,
    'OK'::text;
end;
$$;

revoke all on function public.reserve_household_storage(uuid, bigint, int, text) from public;
grant execute on function public.reserve_household_storage(uuid, bigint, int, text) to authenticated, service_role;

create or replace function public.release_household_storage_reservation(
  p_reservation_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hid uuid;
begin
  select household_id
    into v_hid
  from public.storage_upload_reservations
  where id = p_reservation_id;

  if not found then
    return false;
  end if;

  if auth.role() <> 'service_role' and not public.is_household_member(v_hid) then
    raise exception 'Access denied for reservation %', p_reservation_id;
  end if;

  delete from public.storage_upload_reservations
  where id = p_reservation_id;

  return true;
end;
$$;

revoke all on function public.release_household_storage_reservation(uuid) from public;
grant execute on function public.release_household_storage_reservation(uuid) to authenticated, service_role;

-- 5. Hard Storage INSERT RLS Gate (volatile + per-household advisory lock + incoming size check)
--    Blocks direct Storage REST API uploads that skip cooperative reservations,
--    including parallel waves and single oversized files near the ceiling.
create or replace function public.can_upload_vault_object(
  object_name text,
  incoming_bytes bigint default 0
)
returns boolean
language plpgsql
volatile
security definer
set search_path = public, storage
as $$
declare
  first_segment text;
  v_hid uuid;
  v_incoming bigint := greatest(0, coalesce(incoming_bytes, 0));
  v_used bigint;
  v_quota bigint;
  v_tmp_bytes bigint;
  v_tmp_count int;
  v_scan_tmp_quota_bytes constant bigint := 62914560; -- 60 MB
  v_scan_tmp_max_objects constant int := 5;
begin
  first_segment := split_part(coalesce(object_name, ''), '/', 1);
  if first_segment !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  v_hid := first_segment::uuid;
  if not public.is_household_member(v_hid) then
    return false;
  end if;

  -- Serialize concurrent Storage INSERTs per household so parallel waves see
  -- freshly committed objects under READ COMMITTED before checking caps.
  perform pg_advisory_xact_lock(hashtext('storage_upload:' || v_hid::text));

  -- Dedicated bounded cap for temporary scan staging (`_scan-tmp`)
  if split_part(object_name, '/', 2) = '_scan-tmp' then
    select
      coalesce(sum(coalesce((o.metadata ->> 'size')::bigint, 0)), 0)::bigint,
      count(*)::int
      into v_tmp_bytes, v_tmp_count
    from storage.objects o
    where o.bucket_id = 'vault-files'
      and o.name like (v_hid::text || '/_scan-tmp/%');

    return (coalesce(v_tmp_count, 0) + 1) <= v_scan_tmp_max_objects
       and (coalesce(v_tmp_bytes, 0) + v_incoming) <= v_scan_tmp_quota_bytes;
  end if;

  select u.used_bytes, u.quota_bytes
    into v_used, v_quota
  from public.get_household_storage_usage(v_hid) u;

  return (coalesce(v_used, 0) + v_incoming) <= coalesce(v_quota, 262144000);
end;
$$;

-- Update the Storage INSERT policy so it passes the object's incoming byte size
drop policy if exists "Household members can upload own vault files" on storage.objects;
create policy "Household members can upload own vault files"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'vault-files'
    and public.can_upload_vault_object(
      name,
      coalesce((metadata ->> 'size')::bigint, 0)
    )
  );

-- 6. Atomic Per-User Household Creation Cap (advisory lock eliminates race bypass)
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

  -- Serialize concurrent household creations for the same user email
  perform pg_advisory_xact_lock(hashtext('create_household:' || v_email));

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
