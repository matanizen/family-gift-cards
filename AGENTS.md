---
description: "Family gift-card vault (Next.js/Supabase/Vercel, Hebrew RTL). Lean always-on rules: security invariants, commands, and how to work. Domain detail lives in .agents/rules/ and loads only when relevant."
---

# Family Gift Cards — agent guide

A family vault PWA for gift cards, store credits, and documents: balances,
barcodes/QR for checkout, attachments, household sharing with invites and
roles, expiry reminders. Hebrew RTL, mobile-first (iPhone Home Screen PWA).

Stack: Next.js (App Router) + React + TypeScript + Tailwind, Supabase
(Postgres + RLS + private Storage bucket, Google OAuth), deployed on Vercel.
Production: https://family-gift-cards.vercel.app

Layout: `src/app/` routes + server actions + API routes, `src/components/`
UI, `src/lib/` domain logic (incl. `src/lib/crypto/`, tests in
`src/lib/__tests__/`), `supabase/migrations/` numbered SQL migrations,
`e2e/` Playwright specs, `docs/OPERATIONS.md` for operations.

## Commands

- `npm run verify` — typecheck + lint (errors only) + unit tests, short
  output. Run this before every PR; paste only the failing part if it fails.
- `npm run dev` / `npm run build` / `npm run start`
- `npm run lint` — ESLint (full output)
- `npm run typecheck` — `next typegen && tsc --noEmit` (typegen first:
  route types like `LayoutProps` live in `.next/types/`)
- `npm run test:unit` — unit tests (`src/lib/__tests__/*.test.ts`, node:test)
- `npm run test:e2e` — Playwright (needs a running app + env; not part of
  `verify`)

## Security invariants — never break these

This app holds real families' card codes and documents. When in doubt,
fail closed and ask.

- **Encryption fails closed.** If a key is missing, malformed, or decryption
  fails, stop and surface an error — never fall back to plaintext, never
  store or return unencrypted secrets "temporarily".
- **Redact secrets everywhere.** Card codes, PINs, redeem URLs, tokens, and
  keys never appear in logs, error messages, analytics, URLs/query strings,
  or AI/MCP bridge responses. Bridge/API output is allowlist-only: fields
  are included explicitly, never by spreading a row and deleting fields.
- **RLS is the boundary.** Every household-scoped table has Row-Level
  Security keyed to household membership. App-level checks are a second
  layer, never a substitute. No broad policies (`using (true)`), no
  service-role key in client-reachable code.
- **No production access without explicit approval.** Never run migrations,
  SQL, or scripts against the live Supabase project, and never change
  Vercel production settings/env, unless the user explicitly asked for that
  exact action in this conversation. Writing the migration file is fine;
  applying it is the user's step.
- **Secrets stay out of the repo and logs.** No keys/tokens in code, commits,
  PR text, or test fixtures. `.env*` is gitignored except `.env.example`
  (names only, no values).

## How to work here

- **One conversation, one issue.** Don't bundle unrelated fixes. Keep PRs
  small and focused; if a change grows past its issue, split it or stop and
  say so.
- **Stop after 2 failed attempts.** If the same approach fails twice (tests,
  build, a fix that doesn't take), stop, summarize what you tried and what
  you learned, and ask — don't loop burning tokens on a third guess.
- **Risky path = behavioral test.** Any change touching auth, RLS,
  encryption, redaction, quotas, or deletion ships with a test that would
  fail if the protection regressed (see `src/lib/__tests__/` for patterns).
- **Verify before claiming.** Run `npm run verify` and report the actual
  result. "Should pass" is not a result.
- **Don't read heavy files.** `package-lock.json`, `.next/`, `node_modules/`
  are excluded via `.antigravityignore` — don't work around it; read
  `package.json` and source instead. Read the specific file you need, not
  whole directories.

## Conditional rules (loaded only when relevant)

Domain detail is deliberately NOT in this file, to keep always-on context
small. It loads automatically:

- `.agents/rules/migrations.md` — when touching `supabase/migrations/*.sql`
- `.agents/rules/ui.md` — when touching `src/components/**` or global CSS
- `.agents/rules/encryption.md` — when a task involves encryption / E2EE /
  household keys / envelope crypto
- `.agents/skills/fix-issue-to-pr/` — the issue → fix → verify → PR workflow
- `.agents/skills/verify-app/` — run the app in demo mode, walk critical flows, attach verification evidence (tests + before/after screenshots) to every PR

If a task clearly falls in one of those areas but the rule didn't load,
read the file before writing code.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
