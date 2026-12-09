# Pipeline prototype: autoresearch loop

A closed loop with one measurable signal, the number of eval scenarios passing out of 7. The aim
is a working prototype of the ingest-tracker ↔ Swerve Studio integration, not a good schema.
"prototype" stays in every object name so none of this quietly becomes the design.

## Files

| File | Role | Editable in the loop |
|---|---|---|
| `eval.test.mjs` | The signal. Seven pass/fail scenarios, fixtures named `PROTO-`, frozen at the baseline commit | **Never** |
| `prototype.mjs` | The implementation: ledger → `prototype_pipeline_state` sync (CLI) and `readView()` | **Yes, the only one** |
| `prototype_schema.sql` | The one disposable table, applied by hand to the dev project | No |
| `app/api/pipeline-prototype/route.ts`, `app/(app)/pipeline-prototype/page.tsx` | Thin wrappers around `readView()` | No |
| `program-log.md` | One entry per iteration | Append only |

## The loop

1. Read `prototype.mjs` and the last eval output.
2. Propose **one** change, small enough to name in one line.
3. Run the eval from the repo root and keep the output:
   `node docs/ingest-tracker-merge/prototype/eval.test.mjs 2>&1 | tee /tmp/…/eval-N.log`.
   The score is the `SCORE: n/7` line.
4. If the score is **higher than the current best**, `git commit` `prototype.mjs` and the log entry.
   That is now the best. Otherwise, `git checkout -- docs/ingest-tracker-merge/prototype/prototype.mjs`
   and try something different.
5. Append the iteration to `program-log.md`: number, change attempted, score, kept or rolled back,
   and the failing scenarios with their one-line reason.
6. Repeat until 7/7, or until the distinct approaches are exhausted. A retry of the same idea
   doesn't count as a new approach.

Ties are rolled back, even when the code looks better. The signal decides, not taste.

## Hard rules

- **Never edit `eval.test.mjs`** after the baseline commit. If a scenario looks wrong, stop and
  report it. Weakening the test invalidates the whole run.
- **Supabase:** migrations and queries go only to the owner's dev project `inltgbnnccsinqvyygnr`.
  Never `hofkamcnscdlbboayusm` (Javi's). The eval refuses any other project. Check `.env` before
  any command that writes.
- **Schema:** exactly one table, `prototype_pipeline_state (title_id text, payload jsonb,
  updated_at timestamptz default now())`. No foreign keys, constraints or normalization. If a change
  needs a second table, a foreign key or a constraint, **stop and record it** as a schema limit.
  Don't add it.
- **The invariant the design rests on:** the ingest ledger stays local and authoritative. The sync
  only reads it (read-only open) and never makes an ingest write wait on the network. Studio gets a
  one-way mirror.
- **Git:** commit on `tconnet/pipeline-prototype`. Push only to `fork`, never `origin`. The branch
  starts from `origin/main`, so the local Deal ID workaround (`scripts/import-mt.mjs`) is not in it.
  Keep it that way.
- **Don't touch** issue #15, branch `tconnet/issue-15-title-type`, or the 489 bad Master Tracker
  rows. The eval never reads the Master Tracker or any Studio title it didn't create.
- **Paths:** the view lives at `/pipeline-prototype` and `/api/pipeline-prototype`. Never `/ingest` or
  any variation: that's Studio's manual title-creation form, and the tracker's real name is undecided.

## Known limits of the eval (recorded at the start, not changed during the run)

- It tests the JSON route over HTTP, not the HTML page, which needs a signed-in session.
- It doesn't check that the sync opens the ledger read-only. S6 checks the consequence instead:
  ingest writes must not block.
- S6 uses a refused connection (a dead port, as specified). A black-holed host that times out
  slowly is the harsher case, and it isn't tested.
- The ledger's `licensor` and `content_type` columns are prototype assumptions. In production they
  come from the feed package and source profile, not the ledger.
