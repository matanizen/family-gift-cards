-- ============================================================================
-- Family Vault PWA — Migration 006: Atomic Daily AI Quotas & Storage Usage RPC
-- ============================================================================
-- Adds concurrency-safe PostgreSQL RPCs for Phase 5D mass-adoption guardrails:
-- 1. `consume_household_ai_scan`: Atomically increments daily AI scan usage
--    for a household up to `p_daily_limit` (default 20/day), preventing race
--    conditions across concurrent serverless invocations.
-- 2. `get_household_storage_usage`: Quickly returns total used attachment bytes
--    and the household's configured `storage_quota_bytes` (default 250 MB).
-- ============================================================================

create or replace function public.consume_household_ai_scan(
  p_household_id uuid,
  p_daily_limit int,
  p_usage_date date default (now() at time zone 'Asia/Jerusalem')::date
)
returns table (
  allowed boolean,
  used_count int,
  limit_value int
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit int;
  v_new_count int;
  v_current int;
begin
  if auth.role() <> 'service_role' and not public.is_household_member(p_household_id) then
    raise exception 'Access denied for household %', p_household_id;
  end if;

  v_limit := greatest(1, coalesce(p_daily_limit, 20));

  -- Atomic upsert that increments ONLY when current count < v_limit
  insert into public.household_daily_usage (
    household_id,
    usage_date,
    ai_scans_count,
    updated_at
  )
  values (p_household_id, p_usage_date, 1, now())
  on conflict (household_id, usage_date) do update
    set
      ai_scans_count = public.household_daily_usage.ai_scans_count + 1,
      updated_at = now()
    where public.household_daily_usage.ai_scans_count < v_limit
  returning ai_scans_count into v_new_count;

  if v_new_count is not null then
    return query select true, v_new_count, v_limit;
    return;
  end if;

  select coalesce(ai_scans_count, v_limit)
    into v_current
  from public.household_daily_usage
  where household_id = p_household_id
    and usage_date = p_usage_date;

  return query select false, coalesce(v_current, v_limit), v_limit;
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
set search_path = public
as $$
declare
  v_used bigint;
  v_quota bigint;
begin
  if auth.role() <> 'service_role' and not public.is_household_member(p_household_id) then
    raise exception 'Access denied for household %', p_household_id;
  end if;

  select coalesce(sum(file_size_bytes), 0)::bigint
    into v_used
  from public.item_attachments
  where household_id = p_household_id;

  select coalesce(storage_quota_bytes, 262144000)::bigint
    into v_quota
  from public.households
  where id = p_household_id;

  return query select coalesce(v_used, 0), coalesce(v_quota, 262144000);
end;
$$;
