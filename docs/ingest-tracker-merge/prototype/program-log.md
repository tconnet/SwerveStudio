# Pipeline prototype: loop log

One entry per iteration. Score = scenarios passing out of 7 in `eval.test.mjs`. **Best** is the
score at the last kept commit.

## Setup, before the eval froze

- The table was applied to the owner's dev project `inltgbnnccsinqvyygnr` with RLS on and 0
  constraints. Two things were added beyond the specified `create table`, both access control and
  neither a constraint, key or table:
  - `enable row level security`, like every other public table in this project.
  - `grant insert, update, delete … to service_role`. Without it the table can't be written at all,
    because this project gives `service_role` only SELECT on new tables.
- Two harness bugs were found by running the eval against the stub, and fixed before the freeze.
  Neither touches a scenario:
  1. The live `titles` table has no `series_title` column (the migration file in the repo is older
     than the schema). The fixture stopped setting it.
  2. `service_role` can't DELETE `licensors` (Studio soft-deletes them), so the first harness run
     left one `PROTO-mxgny66e-Licensor` row behind. It was deleted by id through the DB URL, and the
     eval now removes its fixture licensor that way.

  After the fix, a teardown check found 0 `PROTO-` licensors, 0 `PROTO-` titles and 0
  `prototype_pipeline_state` rows.

## Iterations

| # | Change attempted | Score | Kept? | Failing, and why |
|---|---|---|---|---|
| 0 | Baseline: stub `prototype.mjs` (`readView()` returns `[]`, `sync` exits 1) | 0/7 | baseline | All: sync not implemented. The view route answers 200 with no rows |
| 1 | Naive end-to-end: `sync --once` reads the ledger read-only (newest `stage_events` row per item) and inserts one row per title GUID. `readView()` returns stored rows, no Studio join, every licensor unresolved | 2/7 | **kept** (best 0→2) | S1 no Studio metadata · S5 positive control fails (nothing resolves) · S7 second run inserts duplicates · S2, S6 no loop mode |
| 2 | `readView()` joins Studio: `titles` by id for UUID-shaped GUIDs only, licensors by exact name (non-deleted), with unknown names kept and marked `resolved: false` | 4/7 | **kept** (best 2→4) | S7 duplicates on the second run · S2, S6 no loop mode |
