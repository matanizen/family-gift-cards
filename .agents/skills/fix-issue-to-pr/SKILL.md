---
name: fix-issue-to-pr
description: Fix one GitHub issue in family-gift-cards end to end — read the issue, reproduce or verify the problem, make the minimal fix, add a behavioral test for the risky path, run npm run verify, and open a small PR with acceptance criteria checked off. Use when asked to fix, resolve, or implement a specific issue.
---

# Fix an issue → PR

One issue per conversation, one small PR per issue. If the work starts
covering a second issue, stop and split.

## 1. Read the issue properly

- Read the full issue: problem, acceptance criteria, linked PRs/comments.
  Restate the acceptance criteria as a checklist — that's your definition
  of done, verbatim where possible.
- Check for open PRs already touching the same area; don't duplicate or
  silently conflict with them.
- Note which conditional rules apply (migrations / UI / encryption in
  `.agents/rules/`) and read them before writing code.

## 2. Reproduce or verify before fixing

- Reproduce the bug, or verify the claimed behavior in code/tests, before
  changing anything. A failing test that demonstrates the issue is the
  best reproduction.
- If you can't reproduce it, say so with what you tried — don't fix a
  guess. If the issue's premise is wrong, report that instead of coding
  around it.

## 3. Minimal fix

- Smallest change that satisfies the acceptance criteria. No drive-by
  refactors, no reformatting untouched code, no new dependencies without
  saying why.
- Follow `AGENTS.md` security invariants; if the fix touches auth, RLS,
  encryption, redaction, quotas, or deletion, treat it as a risky path
  (step 4 is not optional).
- Schema change needed? Migration file in the same PR per
  `.agents/rules/migrations.md`; never apply it to live Supabase yourself.

## 4. Test the risky path

- Add a behavioral test in `src/lib/__tests__/` (node:test, existing
  patterns) that fails without the fix and passes with it — especially
  for the dangerous case (unauthorized access, wrong household, tampered
  ciphertext, secret leaking into output), not just the happy path.
- Run the new test alone first to confirm it actually exercises the fix.

## 5. Verify

- Run `npm run verify` (typecheck + lint + unit tests, short output).
- Report the real result. If something unrelated was already failing,
  prove it (e.g. fails on clean `main` too) instead of asserting it.
- **Two failed attempts = stop.** If the fix or verify fails twice for
  reasons you don't understand, stop, summarize attempts and findings,
  and ask. Don't burn a third round guessing.

## 6. Open the PR

- Branch from current `main`, focused name (`fix/issue-<n>-<slug>`).
- PR description (English): what was wrong, what changed, how it was
  verified (actual `verify` result), migration steps if any (what the
  user must run, in what order), and the acceptance-criteria checklist
  with each item checked or explicitly marked not-done with a reason.
- Link the issue (`Closes #<n>` only if every criterion is met).
- Don't merge your own PR unless explicitly asked. Don't touch production
  Supabase/Vercel as part of "finishing" the issue.
