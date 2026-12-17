# הכספת המשפחתית (Family Vault PWA)

A secure, mobile-first Hebrew (RTL) Progressive Web App for organizing a
family's gift cards, store credits, and important documents in one place —
from an iPhone Home Screen (standalone mode) or any desktop browser.

Production: https://family-gift-cards.vercel.app

## Features

- **Vault items:** gift cards, store credits, and documents, with balances,
  expiry dates, tags, notes, and file attachments.
- **Checkout mode:** large barcode / QR presentation of card codes for use
  at the register, including offline access to a cached snapshot.
- **Balance tracking:** deduct, mark used, and reactivate with a full
  balance history; sync balances from SMS text or a screenshot.
- **Smart scan:** photograph a card or document and let Gemini AI extract
  the details into the add-item form (also via an iOS Shortcut intake
  endpoint).
- **Households:** multiple family households per account, invite links,
  member roles, and per-household storage / AI-scan quotas.
- **Reminders:** expiry reminders by Web Push and email, plus ICS calendar
  export.
- **Backup & export:** full CSV / JSON export of the vault at any time.

## Security model

- Google OAuth sign-in; every household's data is isolated with Supabase
  Row-Level Security (RLS).
- Attachments live in a private Supabase Storage bucket and are served via
  short-lived signed URLs.
- Sensitive fields (card codes, PINs, receipt/reference numbers, notes) are
  envelope-encrypted at rest: a per-household AES-256-GCM data key wrapped
  by the server-side `VAULT_MASTER_KEY`.
- Optional zero-knowledge E2EE mode: items are encrypted client-side with a
  family passphrase + recovery key, and the server only stores ciphertext.
  In E2EE mode, files are never silently uploaded to the AI scanner.
- See [docs/OPERATIONS.md](docs/OPERATIONS.md) for backup, rollback, and
  disaster-recovery procedures — including the mandatory offline backup of
  `VAULT_MASTER_KEY`.

## Architecture

- **App:** Next.js 16 (App Router) + React 19 + TypeScript + Tailwind CSS v4
- **Backend:** Supabase (PostgreSQL with hybrid relational + JSONB schema,
  Auth, private Storage, Realtime)
- **AI:** Google Gemini for smart scan and balance sync
- **Hosting:** Vercel (including a daily expiry-reminder cron)
- **PWA:** web app manifest, Apple standalone metadata, iOS safe-area
  handling, service worker with offline shell + Web Push

## Local development

Requirements: Node.js 22.

```bash
npm install
npm run dev
```

With no environment variables configured, the app runs in **demo mode**
with sample data — no Supabase project needed to explore the UI.

For live mode, copy the example env file and fill in your own values:

```bash
cp .env.example .env.local
```

Then apply the SQL migrations in `supabase/migrations/` (in order) to your
Supabase project. Every variable is documented in
[.env.example](.env.example); only `NEXT_PUBLIC_SUPABASE_URL` and one of the
`NEXT_PUBLIC_SUPABASE_*_KEY` variants are required for live mode — the rest
enable optional features (AI scan, push, email reminders, encryption).

## Testing

```bash
npm run lint          # ESLint
npm run test:unit     # Node unit tests
npm run test:e2e      # Playwright E2E suite (builds & serves the app)
npm run build         # Production build
```

CI runs an npm audit, TypeScript check, lint, unit tests, production builds
(demo and live-mode configuration), and the Playwright suite on every pull
request.
