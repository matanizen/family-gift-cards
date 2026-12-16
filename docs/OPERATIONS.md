# Operations, Rollback & Disaster Recovery Runbook

This runbook documents operational safeguards for running **הכספת המשפחתית (Family Vault PWA)** safely in production across multiple households.

---

## 1. Critical Secret Escrow (`VAULT_ENCRYPTION_KEY`)

- **Tier 1 Server Envelope Encryption** wraps every household's per-vault AES-256-GCM DEK using `VAULT_ENCRYPTION_KEY` (stored in Vercel Production Environment Variables).
- **Mandatory Backup Rule:** Store an offline copy of `VAULT_ENCRYPTION_KEY` in a dedicated password manager (e.g., 1Password / iCloud Keychain / Bitwarden). If `VAULT_ENCRYPTION_KEY` is ever deleted from Vercel without a copy, Tier 1 encrypted rows in Postgres cannot be decrypted.
- **Tier 2 Zero-Knowledge E2EE** vaults are protected solely by each family's client-side passphrase + Recovery Key (the server never sees them).

---

## 2. Database Backups & Recovery (RPO / RTO)

- **User-Level Backup:** Every family member can export a complete UTF-8 BOM CSV or JSON backup at any time via **Settings → Backup & Export**.
- **Server-Level Backups (Supabase):**
  - Enable **Supabase Pro** for automated daily backups + Point-in-Time Recovery (PITR).
  - Before applying any SQL migration from `supabase/migrations/`, take a manual backup snapshot in **Supabase Dashboard → Database → Backups**.
- **Restore Procedure:**
  1. Pause production traffic or switch to maintenance notice if needed.
  2. Restore Postgres database from the target Supabase snapshot/PITR timestamp.
  3. Verify `VAULT_ENCRYPTION_KEY` in Vercel matches the key active at snapshot time.
  4. Verify Google OAuth login, vault decryption, and attachment signed URLs on a test household.

---

## 3. Application Rollback Strategy

- **Instant App Rollback:** In **Vercel Dashboard → Deployments**, promote the previous known-good production deployment in one click (`Rollback`).
- **Database Migration Safety:** All migrations in `supabase/migrations/` are additive and idempotent (`if not exists`, `create or replace`) so rolling back application code remains schema-compatible. Never drop columns or tables in the same release that removes their code references; remove code first, then drop unused schema objects in a subsequent migration.

---

## 4. Recommended Platform Controls (Zero-Code Dashboard Setup)

1. **Burst Rate Limiting (Vercel Firewall WAF):**
   - Create a Vercel Firewall rate-limit rule on `/api/intake`, `/api/scan`, `/api/balance-sync`, and `/join/*` (e.g., `60 requests / minute / IP`) to complement the atomic Postgres monthly household quotas.
2. **Error Tracking (Sentry):**
   - Connect Sentry (free tier) to capture real-time client React/WebCrypto crashes and server action exceptions.
3. **Uptime & Cron Monitoring:**
   - Add an external HTTPS monitor (Better Stack / UptimeRobot) on `https://family-gift-cards.vercel.app/login` (5-minute interval) and alert on non-200 responses.
4. **Staging Environment:**
   - Provision a second Supabase project (`family-vault-staging`) and assign its keys to Vercel **Preview** environment variables so PR preview deployments rehearse new SQL migrations before merging to `main`.
