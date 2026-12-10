-- ============================================================================
-- Family Vault PWA — Migration 008: Realtime Publication & DELETE Sync
-- ============================================================================
-- Ensures `public.vault_items` and `public.item_attachments` emit Realtime
-- events (including `DELETE` with `household_id` filter) so multi-device family
-- sync stays instant when a partner deletes or updates an item on another phone.
-- ============================================================================

alter table public.vault_items replica identity full;
alter table public.item_attachments replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'vault_items'
    ) then
      alter publication supabase_realtime add table public.vault_items;
    end if;

    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'item_attachments'
    ) then
      alter publication supabase_realtime add table public.item_attachments;
    end if;
  end if;
end $$;

-- Clean up redundant single-column FK (`item_attachments_item_id_fkey`) when the
-- stronger composite FK (`item_attachments_household_item_fkey`) is present so
-- PostgREST never returns PGRST201 ("more than one relationship was found").
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'item_attachments_household_item_fkey'
      and conrelid = 'public.item_attachments'::regclass
  ) then
    alter table public.item_attachments
      drop constraint if exists item_attachments_item_id_fkey;
  end if;
end $$;

notify pgrst, 'reload schema';
