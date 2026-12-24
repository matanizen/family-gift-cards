-- ============================================================================
-- Family Vault PWA — Migration 011: Enforce Normalized Lowercase member_email
-- ============================================================================
-- Mirrors family_members.email (`check (email = lower(trim(email)))`) across
-- credential/subscription tables so exact `.eq()` deletes and lookups never
-- silently miss legacy mixed-case rows.
-- ============================================================================

do $$
declare
  tbl text;
  cname text;
begin
  foreach tbl in array array[
    'push_subscriptions',
    'family_intake_tokens',
    'family_mcp_tokens'
  ] loop
    if to_regclass('public.' || tbl) is not null then
      execute format(
        'update public.%I set member_email = lower(trim(member_email)) where member_email <> lower(trim(member_email))',
        tbl
      );
      cname := tbl || '_member_email_lowercase_chk';
      if not exists (
        select 1
        from pg_constraint
        where conname = cname
          and conrelid = ('public.' || tbl)::regclass
      ) then
        execute format(
          'alter table public.%I add constraint %I check (member_email = lower(trim(member_email)))',
          tbl,
          cname
        );
      end if;
    end if;
  end loop;
end $$;
