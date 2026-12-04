# הכספת המשפחתית (Family Vault PWA)

A secure, mobile-first Hebrew (RTL) Progressive Web App (PWA) for organizing family gift cards, store credits, and important documents in one place — accessible from iPhone (Home Screen standalone mode) and desktop browsers anywhere in the world.

## Architecture Overview

- **Frontend & App:** Next.js 16 (App Router) + React 19 + TypeScript + Tailwind CSS v4
- **Mobile Experience:** PWA (`manifest.webmanifest`, Apple standalone metadata, iOS safe-area handling)
- **Backend & Security (Phase 2):** Supabase PostgreSQL (Hybrid Relational + JSONB), Google OAuth with family allowlist, Row-Level Security (RLS), and Private Storage with short-lived Signed URLs
- **Hosting:** Vercel

## Local Development

```bash
npm install
npm run dev
```

## Roadmap

- [x] **Phase 1:** Next.js + Tailwind RTL scaffold, iPhone PWA config, and interactive UI shell
- [ ] **Phase 2:** Supabase PostgreSQL schema, Row-Level Security (RLS), and Google OAuth allowlist
- [ ] **Phase 3:** Full CRUD + encrypted file uploads via Signed URLs
- [ ] **Phase 4:** Production deployment & iPhone Home Screen installation
