# Operations, Rollback & Disaster Recovery Runbook

This runbook documents operational safeguards for running **הכספת המשפחתית (Family Vault PWA)** in production across multiple households.

It distinguishes what exists in this repository today from aspirational
controls that are **not** in code and have not been verified as configured
in the production dashboards. Do not treat the aspirational section as a
description of the current setup.

---

## 1. Critical Secret Escrow (`VAULT_MASTER_KEY`)

- **Tier 1 server envelope encryption** wraps every household's per-vault
  AES-256-GCM DEK using `VAULT_MASTER_KEY` (stored in Vercel Production
  Environment Variables). In this mode the server decrypts card codes to
  display them to authorized family members; it is not end-to-end
  encryption.
- **Mandatory backup rule:** store an offline copy of `VAULT_MASTER_KEY`
  in a dedicated password manager (e.g., 1Password / iCloud Keychain /
  Bitwarden). If `VAULT_MASTER_KEY` is ever deleted from Vercel without a
  copy, Tier 1 encrypted rows in Postgres cannot be decrypted.
- **Tier 2 end-to-end encryption (E2EE)** vaults are protected solely by
  each family's client-side passphrase + recovery key (the server never
  sees them). There is no operator-side recovery for a lost passphrase
  and recovery key.

---

## 2. Backups & Recovery

No recovery-time or data-loss targets (RPO/RTO) are defined or measured
for this service today; the steps below are the recovery procedure, not a
commitment about how fast it completes or how much recent data survives.

- **User-level backup (exists):** every family member can export a
  complete UTF-8 BOM CSV or JSON backup at any time via **Settings →
  Backup & Export** ("הגדרות וגיבוי" in the app).
- **Server-level backups (depends on the Supabase plan in use):** check
  what the production Supabase project actually provides under
  **Supabase Dashboard → Database → Backups** before relying on it.
  Automated daily backups and Point-in-Time Recovery (PITR) require a
  paid Supabase plan; this repository does not verify which plan the
  production project is on.
- Before applying any SQL migration from `supabase/migrations/`, take a
  manual backup snapshot in **Supabase Dashboard → Database → Backups**
  if the plan allows it.
- **Restore procedure:**
  1. Pause production traffic or switch to a maintenance notice if needed.
  2. Restore the Postgres database from the target Supabase snapshot.
  3. Verify `VAULT_MASTER_KEY` in Vercel matches the key active at
     snapshot time.
  4. Verify Google sign-in, vault decryption, and attachment signed URLs
     on a test household.

---

## 3. Application Rollback

- **App rollback:** in **Vercel Dashboard → Deployments**, promote the
  previous known-good production deployment (`Rollback`).
- **Database migration safety:** migrations in `supabase/migrations/` are
  written to be additive and idempotent (`if not exists`,
  `create or replace`) so rolling back application code remains
  schema-compatible. Keep that rule for new migrations: never drop
  columns or tables in the same release that removes their code
  references; remove code first, then drop unused schema objects in a
  subsequent migration.

---

## 4. What Runs Today

- **Vercel Cron** calls `/api/cron/expiry-reminders` daily (`0 6 * * *`,
  see `vercel.json`) for expiry reminder email/push and stale scan-temp
  cleanup. It requires the cron secret and provider keys configured in
  Vercel; without them the route logs the missing configuration and
  skips sending.
- **In-app quotas** (daily scans, storage) are enforced in Postgres via
  the migrations in `supabase/migrations/`.
- **Vercel Analytics / Speed Insights** render only on Vercel
  deployments (see `src/app/layout.tsx`).

## 5. Aspirational Controls (Not in Code, Not Verified as Configured)

The following are recommendations only. None of them are implemented in
this repository, and this runbook does not claim they are enabled in
production:

1. **Edge rate limiting (Vercel Firewall WAF)** on `/api/intake`,
   `/api/scan`, `/api/balance-sync`, and `/join/*`, to complement the
   in-app Postgres quotas. (A code comment in `src/lib/mcp-bridge-auth.ts`
   assumes edge limiting; treat that as an assumption to verify, not a
   fact.)
2. **Error tracking (e.g., Sentry)** for client and server exceptions.
   Today errors go to `console.error` / platform logs only.
3. **External uptime and cron monitoring** (e.g., Better Stack /
   UptimeRobot) on the production login page and the cron route.
4. **A staging Supabase project** assigned to Vercel Preview environment
   variables so preview deployments rehearse new SQL migrations before
   merging to `main`.
5. **Supabase Pro backups / PITR**, if the production project is not
   already on a plan that includes them.
