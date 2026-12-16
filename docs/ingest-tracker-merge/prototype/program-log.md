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
| 3 | Idempotency via `upsert(rows, { onConflict: "title_id" })` | 0/7 | rolled back | Postgres: "there is no unique or exclusion constraint matching the ON CONFLICT specification", so every sync failed. **First schema limit hit:** an idempotent upsert needs a unique key on `title_id`, which the one-table rule forbids. Not added |
| 4 | Idempotency without a key: delete the batch's `title_id`s, then insert | 5/7 | **kept** (best 4→5) | S2, S6 no loop mode. Known weakness the eval doesn't catch: delete+insert is two requests, not one transaction, so a reader can briefly see a title missing, and two concurrent syncs could still duplicate |
| 5 | Loop mode: one pass every 2 s; a failed pass is logged and retried; SIGTERM stops it. The ledger is opened read-only and closed before any network call | 7/7 | **kept** (best 5→7) | none |

## Result

- **7/7** at `e6303ec`. A repeat run of the same commit also scored 7/7, with no `PROTO-` rows left
  behind either time.
- Loop stopped at 7/7: 5 iterations, 4 kept, 1 rolled back.
- `eval.test.mjs` has exactly one commit, the freeze (`fbd323f`). Its blob hash (`698d25da`) was
  checked before every run.
- Manual check outside the eval: a sync loop pointed at `127.0.0.1:9` logged
  `fetch failed`, retried every pass for 5 s, stayed up, and exited 0 on SIGTERM.
- Route, page and `prototype.mjs` pass `tsc` (no errors in these files) and `eslint`.

## What the eval doesn't prove

- The HTML page at `/pipeline-prototype` was type-checked, not rendered: the eval reads the JSON route.
- Delete-then-insert leaves a window where a reader sees a title missing, and two concurrent syncs
  could duplicate rows. The eval runs one sync at a time and can't see either.
- Every pass rewrites every title, which is O(ledger) per pass. Fine for fixtures, not for 1,500
  live items every 2 s.
- A slow, black-holed Studio host wasn't tested, only a refused port.

---

# Second loop (2026-12-09)

## Re-freeze

The spec changed, so `eval.test.mjs` was rewritten once and re-frozen at commit `180bd42`
(sha256 `e8d98d5d07d578a7ffd13a68cf937a1d036adbb4692fad1b04d872ecc171b90a`).
**The first freeze, `fbd323f` (7 scenarios, blob `698d25da`), is superseded by `180bd42`.** Scores
below are out of 10 and are not comparable with the 7/7 above.

- S1-S7 are carried over verbatim (same bodies, same synthetic `PROTO-` fixtures). Only the header,
  imports, teardown and the score line changed. Teardown now deletes state rows in chunks of 40.
- S8 two concurrent syncs, no duplicate rows (sampled every 100 ms while running, and again after).
- S9 a host that accepts the TCP connection and never answers. Bounds: gives up within 8 s, retries
  within 6 s of giving up, stays up, exits 0 within 4 s of SIGTERM while a retry is in flight.
- S10 the HTML page in a headless browser. No browser library is a project dependency, so the eval
  drives the Chromium headless shell already on this machine (Playwright's cache) over the DevTools
  protocol, with a signed-in `PROTO-` fixture user (`proto-<run>@swerve.tv`, created and deleted by
  the eval). If no browser is found S10 is left out of the score, not stubbed.
- Before the freeze the draft was run once against the old implementation to debug the harness
  (S10 rendered the real page, S8 saw duplicates on 40/40 titles, S9 failed on no give-up). That run
  is not the baseline.
- The eval's hash is verified before every run. After this commit the file is not edited.

## Iterations (second loop)

| # | Change attempted | Score | Kept? | Failing, and why |
|---|---|---|---|---|
| 0 | Baseline: the first loop's `prototype.mjs` (6ad15c4) against the new eval | 8/10 | baseline | S8 duplicates: 40/40 title GUIDs had two rows while two syncs overlapped (delete-then-insert race) · S9 the sync never gave up on a silent host (no request timeout) |
| 1 | Create `prototype_pipeline_state_title_id_key` (unique, `title_id`) and switch delete-then-insert to `upsert(..., { onConflict: "title_id" })`, rows sorted by `title_id` so concurrent writers lock in the same order | 9/10 | **kept** (best 8→9) | S9 as before |
| 2 | Bound every Studio request with a 5 s `AbortSignal.timeout` | 9/10 | rolled back (tie) | S9 only on its last step: SIGTERM during an in-flight retry waited out the rest of the 5 s timeout, exit took >4 s. Give-up and retry already passed |
| 3 | Same 5 s timeout, and abort the in-flight request on SIGTERM/SIGINT (`AbortSignal.any([timeout, shutdown])`) | 10/10 | **kept** (best 9→10) | none |

## Result (second loop)

- **10/10** at the iteration-3 commit, from a measured baseline of **8/10** (not 7). Iterations: 3, 2 kept, 1 rolled back.
- The unique index plus upsert was sufficient for S8; nothing else was needed. The index and the upsert
  were changed together, so the eval does not separate them (with only the index, a losing concurrent
  insert would probably fail its pass and retry rather than duplicate; not tested).
- S9: 5 s request timeout, aborted on shutdown.

## Real data (2026-12-14, owner "go"; outside the loop, eval used as a regression check)

- New source: `sync --tracker <url>` reads the live Ingest Tracker's `/api/ingests` (read-only GET; run
  here through an SSH tunnel to the mini's localhost port, so no token is handled). The ledger
  source the eval tests is unchanged.
- The dev project's titles were re-imported from the Master Tracker first (licensors, series, titles),
  so the 505 Type-corrected rows are in Studio.
- Result: 1,710 tracker items → 1,681 with a Studio title (98.3%), 1,710 in Frequency, and **7 with a
  licensor resolved** (all combat). Reasons shown per row: 1,674 × licensor not in Studio (missing
  from the Licensors tab), 29 × not in the Master Tracker yet, 1,254 × ad breaks in ms (Q3).
- `readView()` now pages the table, batches title and licensor lookups, takes a tracker row's
  licensor from Studio's own link, and returns `reasons`. The page shows totals, the reasons and a
  row-level table. It takes about 4 s for 1,710 rows.
- The frozen eval (`180bd42`) still scores **10/10** with the 1,710 real rows in the table, and its
  teardown left exactly those 1,710 rows.
- `screenshot-real-data-2026-12-14.png` was taken by the eval's S10 while its fixtures were
  loaded, so it shows 1,794 rows: 1,710 real and 84 `PROTO-`.

## Title-page panel (2026-12-14, owner request; outside the loop)

- `components/PipelinePrototypePanel.tsx` renders what the pipeline knows about a title at the
  bottom of Studio's title page (`TitleDetailView.tsx`, one line added). It reads one row through
  `readPipelineFor(titleId)` and fails soft.
- `sync --tracker` now carries the full tracker record per item (Frequency video/program/status,
  cue points in ms, duration, dates, source file) and attaches open failures by channel and title.
  Today none of the 52 open failures matched an item: they are pre-feed (metadata, download).
- Verified on the owner's running dev server against a real title; `tsc` and `eslint` clean.
  `screenshot-title-panel-2026-12-14.png` is the panel on `002b696f…` (Warehouse Cricket, SST).
- The frozen eval could not run this time: Next refuses a second `next dev` while the owner's dev
  server holds the worktree. To be re-run when that server is stopped. Last full run: 10/10 at
  `6a17d16` with real data present.

## Titles going forward: the Studio ingest API flow, built and run (2026-12-14)

Owner: build the integration on our branches without waiting on Javi. Done on both sides and run
once for real against the owner's dev project.

- **Mini side** (`tconnet/studio-submit` in the MacBook clone, `0cc81db`; patch in the session
  scratchpad): `studio_submit.py`, an outbox stage shaped like the Titles outbox. Enqueue is a local
  write in the publish settlement; the HTTP call happens only in the sync cycle. Bounded retry
  (60 s × 2ⁿ, cap 1 h, 12 attempts). Idempotent on the title GUID. Creates the licensor (with its
  primary channel) and the series first when Studio lacks them. Off by default
  (`studio_submit_enabled`), per channel code. 14 new tests; 40 pass with the config and Titles
  worker modules.
- **Studio side** (`85da3c4`): `POST /api/titles` takes `source_files` (the pipeline's Wasabi keys,
  copied into Studio's path with the originals kept), `ad_breaks_ms`, `source_frame_rate`,
  `ad_breaks_qc`, `source`. `buildFeed` emits cue points straight from milliseconds. Migration
  `20261214210000_pipeline_title_fields` applied to the dev project only.
- **Run** (8 s): a real MTN episode published by the pipeline 2026-12-14 22:30 UTC, "Trump's G20
  Disaster Just Got Even Worse", `72630051…`, not yet in Studio. Studio created licensor
  Meidas Touch Network (primary channel meidas-touch), series The MeidasTouch Podcast, and the
  title (S2E561, TV-G, two ad breaks at 278,740 and 691,120 ms, `source: ingest-platform`, Sling ID
  generated). It copied the three files to
  `MeidasTouchNetwork/TheMeidasTouchPodcast/MEID_TheMeidasTouchPodcast_S02E561.*`; the originals
  under `videos/IdpHI1l6ubo/` are unchanged (sizes checked). Frequency status "In MRSS feed". The
  feed Studio would publish has the item with `cuepoints 278740,691120` and a signed link to the
  copy. It was not uploaded: the dev project has no `FEEDS_AWS_*` keys, and the response says so.
- The title page shows it with the pipeline panel (ING-1744, Frequency video, two cue points).
  `screenshot-api-submit-title-2026-12-14.png`, `screenshot-api-submit-panel-2026-12-14.png`.

Dev-only state this left behind: `channels.meidas-touch.feed_enabled = true` in the dev project;
one licensor, one series and one title created there; three copied objects in the real Wasabi
bucket under the Master Tracker path (harmless duplicates of published files).

Not done: the source frame rate is null (the pipeline doesn't record fps yet); genres are not
sent (the profile's "news, politics" aren't Roku genre names); the stage isn't deployed on the
mini; the frozen eval didn't run (the owner's dev server holds the worktree).

## Merged Javi's main; dev project level with it (2026-12-16)

- `origin/main` `188e50d` merged as `266e659`: 22 commits, no conflicts, type-check clean after
  `next typegen` (his new routes had made the generated route types stale). The prototype's changes
  (source_files copy, ad_breaks_ms, feed cue points from ms, the panel) all survive the merge.
- Ten of his migrations applied to the dev project with `db push --include-all` (plain `db push`
  skips anything older than the newest applied version, which was ours): the seven from 12-11
  (channels lose `slug`, all Frequency channels registered, licensors' primary channels, Bulwark
  feed, Frequency program statuses, title platform URL), the two programming-protocols ones from
  12-14, and the shelf-defaults one from 12-15.
- Frozen eval (`180bd42`) on the merged code and schema: **10/10**, no `PROTO-` residue.
- After the migrations: 8 channels in the dev project (Meidas, Bulwark and Don Lemon feeds on;
  Meidas is the dev-only flag from 12-14); the demo title still reads with `source` and
  `ad_breaks_ms`; licensors resolved in the mirror rose from 7 to 10.
