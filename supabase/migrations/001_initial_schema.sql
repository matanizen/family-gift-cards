-- ============================================================================
-- Family Vault PWA — Initial PostgreSQL Schema, RLS Policies & Private Storage
-- ============================================================================
-- Run this entire script once in your Supabase Dashboard -> SQL Editor.
-- Afterwards, insert your own Google email into `public.family_members`
-- as the first 'admin' (see the commented INSERT at the very bottom).
-- ============================================================================

-- 1. Family Allowlist Table
-- Only Google accounts whose email exists here can read/write ANY vault data.
create table if not exists public.family_members (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(trim(email))),
  display_name text not null,
  role text not null default 'member' check (role in ('admin', 'member')),
  created_at timestamptz not null default now()
);

-- 2. Main Vault Items Table (Hybrid Relational + JSONB)
-- Common searchable/sortable fields live in regular columns;
-- type-specific fields (balance, cardCode, pinCode, documentCategory, etc.)
-- live in `metadata` (JSONB) so adding new item types needs zero migrations.
create table if not exists public.vault_items (
  id uuid primary key default gen_random_uuid(),
  item_type text not null check (item_type in ('gift_card', 'store_credit', 'document')),
  title text not null,
  merchant_or_issuer text not null,
  status text not null default 'active' check (status in ('active', 'used', 'expired', 'archived')),
  expires_at date,
  notes text,
  tags text[] not null default '{}',
  metadata jsonb not null default '{}'::jsonb,
  created_by_email text not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_vault_items_type on public.vault_items (item_type);
create index if not exists idx_vault_items_status on public.vault_items (status);
create index if not exists idx_vault_items_expires_at on public.vault_items (expires_at);
create index if not exists idx_vault_items_created_at on public.vault_items (created_at desc);

-- 3. Item Attachments Table (Metadata pointing to Supabase Private Storage)
create table if not exists public.item_attachments (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.vault_items (id) on delete cascade,
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null,
  file_size_bytes bigint not null check (file_size_bytes >= 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_item_attachments_item_id on public.item_attachments (item_id);

-- 4. Automatic `updated_at` Timestamp Trigger
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_vault_items_updated_at on public.vault_items;
create trigger trg_vault_items_updated_at
  before update on public.vault_items
  for each row execute function public.set_updated_at();

-- 5. Security Helper Functions for Row-Level Security (RLS)
-- `security definer` with locked `search_path` allows RLS policies on
-- `family_members` to check membership without causing infinite SQL recursion.
create or replace function public.is_family_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.family_members
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

create or replace function public.is_family_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.family_members
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
      and role = 'admin'
  );
$$;

-- 6. Enable Row-Level Security (Default Deny Everything!)
alter table public.family_members enable row level security;
alter table public.vault_items enable row level security;
alter table public.item_attachments enable row level security;

-- Policies for `family_members`
drop policy if exists "Family members can read allowlist" on public.family_members;
create policy "Family members can read allowlist"
  on public.family_members
  for select
  to authenticated
  using (public.is_family_member());

drop policy if exists "Admins can insert family members" on public.family_members;
create policy "Admins can insert family members"
  on public.family_members
  for insert
  to authenticated
  with check (public.is_family_admin());

drop policy if exists "Admins can update family members" on public.family_members;
create policy "Admins can update family members"
  on public.family_members
  for update
  to authenticated
  using (public.is_family_admin())
  with check (public.is_family_admin());

drop policy if exists "Admins can delete family members" on public.family_members;
create policy "Admins can delete family members"
  on public.family_members
  for delete
  to authenticated
  using (public.is_family_admin());

-- Policies for `vault_items`
drop policy if exists "Family members have full access to vault_items" on public.vault_items;
create policy "Family members have full access to vault_items"
  on public.vault_items
  for all
  to authenticated
  using (public.is_family_member())
  with check (public.is_family_member());

-- Policies for `item_attachments`
drop policy if exists "Family members have full access to item_attachments" on public.item_attachments;
create policy "Family members have full access to item_attachments"
  on public.item_attachments
  for all
  to authenticated
  using (public.is_family_member())
  with check (public.is_family_member());

-- 7. Private Storage Bucket for Voucher Photos & Important Documents
-- `public = false` guarantees files are NEVER publicly accessible by URL;
-- authorized members receive short-lived Signed URLs generated on the server.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'vault-files',
  'vault-files',
  false,
  52428800, -- 50 MB per file
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Family members can read vault files" on storage.objects;
create policy "Family members can read vault files"
  on storage.objects
  for select
  to authenticated
  using (bucket_id = 'vault-files' and public.is_family_member());

drop policy if exists "Family members can upload vault files" on storage.objects;
create policy "Family members can upload vault files"
  on storage.objects
  for insert
  to authenticated
  with check (bucket_id = 'vault-files' and public.is_family_member());

drop policy if exists "Family members can delete vault files" on storage.objects;
create policy "Family members can delete vault files"
  on storage.objects
  for delete
  to authenticated
  using (bucket_id = 'vault-files' and public.is_family_member());

-- ============================================================================
-- NEXT STEP: Add yourself as the first admin (replace with your Google email!)
-- ============================================================================
-- insert into public.family_members (email, display_name, role)
-- values ('your.email@gmail.com', 'מתן', 'admin');
