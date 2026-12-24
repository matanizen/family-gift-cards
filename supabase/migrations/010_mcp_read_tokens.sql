-- ============================================================================
-- Family Vault PWA — Migration 010: Read-Only MCP Bridge Tokens
-- ============================================================================
-- Stores SHA-256 hashes of per-member revocable READ-ONLY Bearer tokens used
-- by external AI assistants / Personal AI Chief of Staff MCP servers calling
-- GET /api/mcp-bridge/{summary,search,items/:id}.
--
-- Security invariants:
-- 1. Raw secret tokens (`fvr_...`) are NEVER stored in the database.
-- 2. Strictly separate from `family_intake_tokens` (least-privilege: read-only
--    tokens can never write items, delete data, or consume Gemini scan quota).
-- 3. Scoped to a single `household_id` with `on delete cascade`, 90-day default
--    expiration (`expires_at`), and strict RLS.
-- ============================================================================

create table if not exists public.family_mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  member_email text not null,
  label text not null default 'AI Chief of Staff (MCP)',
  token_hash text not null unique,
  token_prefix text not null,
  expires_at timestamptz not null default (now() + interval '90 days'),
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.family_mcp_tokens
  add column if not exists expires_at timestamptz not null default (now() + interval '90 days');

create index if not exists idx_family_mcp_tokens_household
  on public.family_mcp_tokens (household_id, member_email);

alter table public.family_mcp_tokens enable row level security;

drop policy if exists "Household members manage own MCP read tokens" on public.family_mcp_tokens;
create policy "Household members manage own MCP read tokens"
  on public.family_mcp_tokens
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
