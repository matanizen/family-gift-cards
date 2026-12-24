---
trigger: glob
globs: "supabase/migrations/*.sql, **/supabase/migrations/*.sql"
description: "Supabase SQL migration rules: same-PR shipping, RLS on every new table, no broad policies, backfill and rollback checks."
---

# Database migrations

Applies to `supabase/migrations/*.sql`. Migrations are numbered
(`001_…`, `002_…`, …) and applied manually by the user in the Supabase SQL
Editor — you write the file, you never apply it to the live project.

- **Same PR as the code.** A schema change and the code that depends on it
  ship in one PR, so review sees both sides. State in the PR description
  that the migration must be run before/with deploy, and in what order.
- **Next number, descriptive name.** Continue the existing sequence; never
  edit or renumber a migration that may already have run in production —
  write a new one that fixes forward.
- **RLS on every new table.** `alter table … enable row level security`
  plus explicit policies scoped to household membership (follow the pattern
  of the nearest existing household-scoped table). A new table without RLS
  is a blocker, not a follow-up.
- **No broad policies.** No `using (true)`, no `with check (true)`, no
  policies granted to `anon` on household data, no blanket
  `grant all … to authenticated`. Every policy names who (which role /
  membership check) and which rows.
- **Check existing policies you touch.** When altering a table, re-read its
  current policies in earlier migrations; don't silently widen or drop
  them. Prefer exact-match predicates over pattern matching on identity
  fields (e.g. email): `.eq`, not `ilike`/wildcards.
- **Backfill deliberately.** New `not null` columns need a default or an
  explicit backfill step in the same migration; say how existing rows are
  handled. Large backfills: note expected row counts and lock impact.
- **Rollback story.** In the PR description: how to undo (drop/reverse SQL)
  and whether it's safe after new code has written data. If it isn't
  reversible, say so plainly.
- **Constraints over app checks.** Uniqueness, email normalization, quota
  invariants — enforce in SQL where feasible; app validation is UX, the
  constraint is the guarantee.
- **Idempotent where reasonable.** `if not exists` / `create or replace`
  so a partially-applied run can be re-run safely; note it when a statement
  can't be.
