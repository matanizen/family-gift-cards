---
name: verify-app
description: Verify a family-gift-cards change in the running app, not just in tests — run the app in demo mode, walk the critical flows, run the relevant Playwright e2e specs, get before/after screenshots from the CI artifact at mobile viewport for UI changes, and attach the evidence to the PR. Use before opening any PR, and whenever asked to verify, check, or prove a change works.
---

# Verify the app → evidence in the PR

Passing tests do not prove the app starts, renders in Hebrew RTL, or
survives the checkout flow. This skill is how you prove a change works:
run the app, walk the critical flows, and put the evidence in the PR.
"Should work" is not a result; a screenshot and a test summary are.

## 1. Run the app (demo mode — no secrets needed)

Requirements: Node.js 22 (see README).

```bash
npm install
npm run dev        # http://localhost:3000
```

- With **no environment variables set**, the app runs in **demo mode**
  with sample data (`src/data/demo-items.ts`: e.g. `demo-buyme-1`
  BUYME gift card, `demo-fox-2` Dream Card, `demo-doc-car-5` car
  insurance document). No Supabase project, no login, no secrets.
  This is the default verification environment — use it unless the
  change specifically touches live-mode behavior.
- Do **not** copy `.env.example` to `.env.local` just to verify: setting
  `NEXT_PUBLIC_SUPABASE_URL` + a publishable key switches the app to
  live mode (Google OAuth, real household data). Never verify against
  production data or the live Supabase project (AGENTS.md invariant).
- What demo mode does **not** prove: Google OAuth sign-in, RLS
  isolation, invite links, service-role paths, real AI smart scan
  (`GEMINI_API_KEY`), push/email reminders. If your change touches
  those, say so in the PR under "Not verified" (step 5) instead of
  implying demo mode covered them. E2E specs mock `/api/scan` where
  needed — follow that pattern rather than calling the real API.
- The app is ready when `#vault-workspace[data-hydrated="true"]` is
  visible (the same signal `e2e/vault.spec.ts` waits for). If the dev
  server fails to start, that is a finding, not a footnote: report the
  exact error and stop (step 6).

## 2. Walk the critical flows

On every change, in demo mode, at a mobile viewport (390×844, the
iPhone size the e2e suite uses) unless the change is desktop-only:

1. **Vault list loads** — demo cards render, `dir="rtl"`, `lang="he"`,
   single H1, no console errors.
2. **Search** — `#global-search-input` finds a card (try "עזריאלי");
   a no-match search shows `#empty-clear-search` and clearing restores
   the list.
3. **Add card** — add a gift card (title, merchant, amount; try USD via
   `#input-currency`) and a store credit with a receipt number; both
   appear in the list; Escape closes the add modal.
4. **Checkout barcode/QR** — open `#vault-card-demo-fox-2`, enter
   cashier mode (`#cashier-code-modal`): barcode renders, PIN shows,
   "ללא מקפים" toggle re-encodes, QR switch (`#cashier-mode-qr`)
   renders. Maximum contrast, no glass over the code (ui.md rule).
5. **Balance edit** — on `demo-buyme-1`: over-balance deduction shows
   the Hebrew error; a fractional deduction succeeds; mark used →
   reactivate restores the exact previous balance, not the original.
6. **Expiry display** — expiry reminders modal opens and lists the
   soon-expiring demo item; dates render in Hebrew format.
7. **Offline** — after first load, go offline: `#offline-mode-banner`
   appears, reload still shows the vault from the cached snapshot,
   cashier barcode/QR still work, write actions are guarded with a
   Hebrew message. (Full check: the Phase 4A test in
   `e2e/vault.spec.ts`.)
8. **RTL/Hebrew rendering** — no clipped header, no horizontal
   overflow in modals, numbers/codes stay LTR inside RTL layout,
   touch targets ≥ 44px (ui.md rule).

You do not need to hand-walk all eight if the e2e suite covers them for
your change (step 3) — but a flow your change touches gets walked or
spec'd, never assumed.

## 3. Run the tests that match the change

```bash
npm run verify     # typecheck + lint (errors only) + unit tests
npm run build      # required before e2e: Playwright serves the build
npm run test:e2e   # full Playwright suite against http://127.0.0.1:3000
```

- `test:e2e` does **not** build for you: `playwright.config.ts` starts
  `npm run start -- --port 3000`, so run `npm run build` first or the
  suite tests a stale build. (CI does build → e2e in that order.)
- For a focused change, run the relevant spec first, e.g.
  `npx playwright test e2e/vault.spec.ts`, then the full suite before
  the PR. UI changes: also the matching `e2e/ui-*.spec.ts`.
- E2E runs demo mode by default (`PLAYWRIGHT_BASE_URL` defaults to
  `http://127.0.0.1:3000`, system Chrome via `PLAYWRIGHT_CHANNEL`).
  A green suite on a stale build proves nothing — note the build step
  in your evidence.
- Report actual numbers: tests passed/failed, and paste only the
  failing part when something fails.

## 4. UI changes: before/after screenshots come from CI

Do not depend on capturing screenshots in your local sandbox — it
may not be able to run the app, and a UI PR shipped without
screenshots for exactly that reason (#110). CI does it instead:

- `.github/workflows/pr-screenshots.yml` runs on UI PRs
  (`src/**`, `public/**`, capture spec/config/workflow changes). It
  shoots the PR head ("after", strict: every state must capture) and
  the base commit with the same spec copied over ("before", tolerant:
  a state that does not exist yet on base is recorded in
  `before/manifest.json`, not a failure), demo mode, 390×844,
  reduced motion, explicit theme.
- States captured by `e2e/pr-screenshots.spec.ts`: vault list,
  search collapsed (header), search expanded, empty search state,
  checkout barcode, vault dark, search expanded dark. If your change
  adds a screen/state reviewers must see, extend the spec in the
  same PR.
- The pairs land in the `pr-screenshots-<PR number>` workflow
  artifact (kept 14 days), and CI posts/updates one PR comment
  linking the run. In your PR Verification section, link that
  artifact/run and name the files — do not claim screenshots exist
  until the run produced them.
- Check the screenshots yourself (download the artifact): RTL
  alignment, contrast (WCAG AA), clipped text, overflow, glass only
  on the navigation layer. A state missing from `before/` is
  evidence too — say what it means.
- Local before/after captures are still welcome when your
  environment can run the app (same viewport, same demo data), but
  they supplement CI, never replace it. If the CI screenshot job
  did not run or produced nothing, the PR says so and why.

## 5. Hard rule: no PR without evidence

Every PR description includes a **Verification** section:

- `npm run verify` result (actual outcome, not "should pass").
- E2E: which specs ran, pass/fail counts, and that the build was fresh.
- UI changes: link to the CI `pr-screenshots-<PR number>` artifact/run
  and the before/after files in it (step 4); if screenshots are
  missing, state that and why.
- Flows walked by hand (step 2), if any beyond the specs.
- **Not verified:** everything demo mode cannot prove for this change
  (live auth/RLS, real AI scan, push/email, production data), stated
  plainly. An honest "not verified" is required; silence reads as
  "verified" and is not acceptable.

If you cannot produce the evidence (app won't start, suite won't run,
no browser available), the PR says exactly that and why — or you stop
and ask before opening it. Never open a PR claiming verification that
did not happen.

## 6. When verification fails

- Report **expected vs observed**, the exact location (screen, element
  id, spec name, console/server error), and what you already tried.
- **Two failed attempts = stop** (AGENTS.md rule): summarize attempts
  and findings and ask, instead of a third guess.
- A failure that also happens on clean `main` is pre-existing — prove
  it by running the same check on `main`, and say so in the PR with
  that evidence. Don't assert it.
- Never "fix" a verification failure by weakening the check (deleting
  a spec, loosening an assertion, hiding a console error) unless the
  check itself is the bug, explained in the PR.
