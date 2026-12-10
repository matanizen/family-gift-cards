-- ============================================================================
-- Family Vault PWA — Migration 009: Scale, Cron Idempotency & Race Hardening
-- ============================================================================
-- 1. `expiry_reminder_dispatches`: Idempotency log preventing duplicate daily
--    cron notifications per household/date.
-- 2. `list_stale_scan_temp_objects`: Single-query service_role RPC listing
--    orphaned `_scan-tmp` blobs directly from `storage.objects` (replaces N+1
--    per-household Storage `.list()` loops).
-- 3. `redeem_household_invite_tx`: Single-transaction atomic invite redemption
--    (`FOR UPDATE` lock on `household_invites` + `family_members` insert)
--    eliminating concurrent `max_uses` races and mis-rollbacks.
-- 4. `trg_prevent_last_admin_removal`: Serialized `BEFORE DELETE OR UPDATE`
--    trigger preventing two co-admins from leaving or demoting simultaneously
--    and stranding a household with zero admins (while allowing cascade delete).
-- ============================================================================

-- 1. Daily Cron Idempotency Table (service_role only)
create table if not exists public.expiry_reminder_dispatches (
  household_id uuid not null references public.households (id) on delete cascade,
  dispatch_date date not null,
  dispatched_at timestamptz not null default now(),
  primary key (household_id, dispatch_date)
);

alter table public.expiry_reminder_dispatches enable row level security;

-- 2. Single-Query Stale `_scan-tmp` Listing RPC (service_role only)
create or replace function public.list_stale_scan_temp_objects(
  p_older_than_minutes int default 60,
  p_limit int default 500
)
returns table (object_name text)
language plpgsql
stable
security definer
set search_path = public, storage
as $$
declare
  v_mins int := greatest(5, least(coalesce(p_older_than_minutes, 60), 10080));
  v_lim int := greatest(1, least(coalesce(p_limit, 500), 1000));
begin
  if auth.role() <> 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED';
  end if;

  return query
  select o.name::text as object_name
  from storage.objects o
  where o.bucket_id = 'vault-files'
    and (
      o.name like '_scan-tmp/%'
      or o.name like '%/_scan-tmp/%'
    )
    and o.created_at < now() - make_interval(mins => v_mins)
  order by o.created_at asc
  limit v_lim;
end;
$$;

-- 3. Transactional Invite Redemption RPC (service_role only)
create or replace function public.redeem_household_invite_tx(
  p_token_hash text,
  p_user_id uuid,
  p_email text,
  p_display_name text
)
returns table (
  household_id uuid,
  household_name text,
  already_member boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invite record;
  v_household_name text;
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_clean_display text := left(trim(coalesce(p_display_name, '')), 60);
  v_exists boolean;
begin
  if auth.role() <> 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED';
  end if;

  if v_clean_email = '' or p_user_id is null then
    raise exception 'INVALID_USER';
  end if;

  if v_clean_display = '' then
    v_clean_display := split_part(v_clean_email, '@', 1);
  end if;

  -- Lock the invite row to serialize concurrent redemptions cleanly
  select i.id, i.household_id, i.role, i.expires_at, i.max_uses, i.use_count
    into v_invite
  from public.household_invites i
  where i.token_hash = p_token_hash
  for update;

  if not found then
    raise exception 'INVITE_NOT_FOUND';
  end if;

  if v_invite.expires_at <= now() then
    raise exception 'INVITE_EXPIRED';
  end if;

  select coalesce(nullif(trim(h.name), ''), 'הכספת המשפחתית')
    into v_household_name
  from public.households h
  where h.id = v_invite.household_id;

  -- Already a member? Succeed idempotently without consuming a slot
  select exists(
    select 1
    from public.family_members fm
    where fm.household_id = v_invite.household_id
      and lower(fm.email) = v_clean_email
  ) into v_exists;

  if v_exists then
    return query select v_invite.household_id, v_household_name, true;
    return;
  end if;

  if v_invite.use_count >= v_invite.max_uses then
    raise exception 'INVITE_EXHAUSTED';
  end if;

  update public.household_invites
  set use_count = use_count + 1
  where id = v_invite.id;

  insert into public.family_members (
    household_id,
    user_id,
    email,
    display_name,
    role
  )
  values (
    v_invite.household_id,
    p_user_id,
    v_clean_email,
    v_clean_display,
    case when v_invite.role = 'admin' then 'admin' else 'member' end
  );

  return query select v_invite.household_id, v_household_name, false;
end;
$$;

-- 4. Last-Admin Protection Trigger (serializes simultaneous co-admin leaves/demotions)
create or replace function public.prevent_last_admin_removal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_household_exists boolean;
  v_other_members int;
  v_other_admins int;
begin
  -- Only applies when removing or demoting an admin
  if old.role <> 'admin' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'UPDATE' and new.role = 'admin' then
    return new;
  end if;

  -- Allow cascading deletes when the parent household itself is being deleted
  select exists(
    select 1 from public.households where id = old.household_id
  ) into v_household_exists;

  if not v_household_exists then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  -- Lock parent household row to serialize concurrent co-admin operations
  perform 1 from public.households where id = old.household_id for update;

  select
    count(*)::int,
    count(*) filter (where role = 'admin')::int
    into v_other_members, v_other_admins
  from public.family_members
  where household_id = old.household_id
    and id <> old.id;

  if v_other_members > 0 and v_other_admins = 0 then
    raise exception 'LAST_ADMIN_REQUIRED';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists trg_prevent_last_admin_removal on public.family_members;
create trigger trg_prevent_last_admin_removal
  before delete or update of role on public.family_members
  for each row execute function public.prevent_last_admin_removal();
