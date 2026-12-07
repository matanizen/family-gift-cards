-- ============================================================================
-- Family Vault PWA — Migration 003: Web Push Notification Subscriptions
-- ============================================================================
-- Stores Web Push (VAPID) subscriptions for each family member's devices
-- (iPhone Home Screen PWA, Android, Desktop Chrome/Safari) so the daily Cron
-- job can deliver native lock-screen expiry notifications.
-- ============================================================================

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  member_email text not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_push_subscriptions_member_email
  on public.push_subscriptions (member_email);

alter table public.push_subscriptions enable row level security;

drop policy if exists "Family members can manage push subscriptions" on public.push_subscriptions;
create policy "Family members can manage push subscriptions"
  on public.push_subscriptions
  for all
  to authenticated
  using (public.is_family_member())
  with check (public.is_family_member());
