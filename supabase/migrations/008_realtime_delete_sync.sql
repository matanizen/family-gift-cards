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
