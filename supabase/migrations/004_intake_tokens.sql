-- ============================================================================
-- Family Vault PWA — Migration 004: Personal iOS Shortcut / Intake API Tokens
-- ============================================================================
-- Stores SHA-256 hashes of per-member revocable personal intake tokens used by
-- Apple Shortcuts (Share Sheet -> "הוסף לכספת" -> POST /api/intake).
-- Raw secret tokens are NEVER stored in the database; each member manages only
-- their own tokens via RLS.
-- ============================================================================

create table if not exists public.family_intake_tokens (
  id uuid primary key default gen_random_uuid(),
  member_email text not null,
  label text not null default 'iPhone Shortcut',
  token_hash text not null unique,
  token_prefix text not null,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_family_intake_tokens_member_email
  on public.family_intake_tokens (member_email);

alter table public.family_intake_tokens enable row level security;

drop policy if exists "Family members manage own intake tokens" on public.family_intake_tokens;
create policy "Family members manage own intake tokens"
  on public.family_intake_tokens
  for all
  to authenticated
  using (
    public.is_family_member()
    and lower(member_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
  with check (
    public.is_family_member()
    and lower(member_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
