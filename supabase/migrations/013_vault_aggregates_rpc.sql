-- ============================================================================
-- Family Vault PWA — Migration 013: Vault Pagination Index & SQL Aggregates
-- ============================================================================
-- Eliminates the silent 1,000-row PostgREST truncation cliff (Issue #59):
-- 1. Composite index on `(household_id, created_at desc, id desc)` for stable,
--    fast paginated queries across large multi-year family vaults.
-- 2. `get_household_vault_aggregates`: SQL-side exact counts & multi-currency
--    active balance sums computed over ALL rows in the household regardless of
--    how many pages are currently loaded in the browser.
-- ============================================================================

create index if not exists idx_vault_items_household_created_id
  on public.vault_items (household_id, created_at desc, id desc);

create or replace function public.get_household_vault_aggregates(
  p_household_id uuid,
  p_today date default (now() at time zone 'Asia/Jerusalem')::date
)
returns table (
  total_count int,
  active_vouchers_count int,
  documents_count int,
  balance_ils numeric,
  balance_usd numeric,
  balance_eur numeric,
  e2ee_count int
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.role() <> 'service_role' and not public.is_household_member(p_household_id) then
    raise exception 'Access denied for household %', p_household_id;
  end if;

  return query
  with scoped as (
    select
      vi.item_type,
      vi.status,
      vi.expires_at,
      coalesce(vi.is_e2ee, false) as is_e2ee,
      coalesce(vi.metadata ->> 'currency', 'ILS') as currency,
      case
        when (vi.metadata ->> 'remainingBalance') ~ '^-?[0-9]+(\.[0-9]+)?$'
          then greatest(0, (vi.metadata ->> 'remainingBalance')::numeric)
        else 0::numeric
      end as remaining_balance
    from public.vault_items vi
    where vi.household_id = p_household_id
  )
  select
    count(*)::int as total_count,
    count(*) filter (
      where not is_e2ee
        and item_type in ('gift_card', 'store_credit')
        and status = 'active'
        and (expires_at is null or expires_at >= p_today)
    )::int as active_vouchers_count,
    count(*) filter (
      where not is_e2ee
        and item_type = 'document'
        and status = 'active'
    )::int as documents_count,
    coalesce(sum(remaining_balance) filter (
      where not is_e2ee
        and item_type in ('gift_card', 'store_credit')
        and status = 'active'
        and (expires_at is null or expires_at >= p_today)
        and currency = 'ILS'
    ), 0)::numeric as balance_ils,
    coalesce(sum(remaining_balance) filter (
      where not is_e2ee
        and item_type in ('gift_card', 'store_credit')
        and status = 'active'
        and (expires_at is null or expires_at >= p_today)
        and currency = 'USD'
    ), 0)::numeric as balance_usd,
    coalesce(sum(remaining_balance) filter (
      where not is_e2ee
        and item_type in ('gift_card', 'store_credit')
        and status = 'active'
        and (expires_at is null or expires_at >= p_today)
        and currency = 'EUR'
    ), 0)::numeric as balance_eur,
    count(*) filter (where is_e2ee)::int as e2ee_count
  from scoped;
end;
$$;

revoke all on function public.get_household_vault_aggregates(uuid, date) from public;
grant execute on function public.get_household_vault_aggregates(uuid, date) to authenticated, service_role;
