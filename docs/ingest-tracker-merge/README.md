# Merging the Ingest Tracker into Swerve Studio — design

Status: **proposal**. No app code, nothing applied. The proposed migrations are in
[`proposed-migrations/`](proposed-migrations/), outside `supabase/migrations/` so `supabase db push`
cannot pick them up. Written 2026-12-08 on branch `tconnet/ingest-tracker-merge`.

## Summary

1. **The tracker is mostly a sync engine, not a workflow tool.** It has 1,511 items. Every
   one has `assignee: null` and `priority: Medium`, and none has a due date, requestor, program
   ID, note or tag. Every status change is machine-made: 432 items were auto-completed, and the rest
   are `New`. The only actions people made in its 1,000-entry activity log (which covers 2026-12-03 to 12-08) were
   eight schedule removals. What the tracker really holds is *observations*: what each MRSS feed
   published, what Frequency Studio has, whether the Master Tracker has the GUID, and failure reports from the pipeline.
2. **Most of what each item carries duplicates Studio.** For the 1,482 items whose GUID is in the
   sheet, the tracker's rating, series, season, episode and duration agree with the Master Tracker
   on 1,479–1,482 of them. Those fields stop being tracker-owned (§1).
3. **Central question (§3): all of the tracker's own data can live in remote Postgres, and none of
   the ledger can.** Work items, stage events and holds are not tracker data. They live in the
   ingest **ledger**, the SQLite file the pipeline writes inside every stage. It stays local and
   authoritative, and Studio gets a one-way mirror. The pipeline touches the tracker in exactly two
   places: failure reports (writes) and media retention (a read). Moving the tracker remote is safe
   if the writes go through a **local outbox** and the read **fails closed**, which it already does.
   Done that way, an outage of Postgres, the internet or the Supabase project never stops ingest.
4. **The constraint mismatch (§4) blocks the merge more than the schema does.** 3,084 of 8,518 Titles
   rows (36.2%) fail Studio's rules. Four rules account for 98.6% of them: synopsis over 250
   characters (1,414 rows), Rating `NR` (1,034), Type (451) and Ad Breaks notation (382). 92% fail
   exactly one rule. For most of them, Studio's constraint is narrower than how the business
   records titles. The exception is **Type: all 450 tracker items that Studio rejects fail on Type,
   and the pipeline writes those values itself.** `tracker_titles.py` puts the feed's
   `media:category` (`Sports`, `News/Politics`) into the Type column.
5. **The 2,111 unlinked licensors are not a name-matching problem.** Near-misses account for 64
   rows. The other 2,047 name licensors that are **not in the Licensors tab at all**: Meidas Touch
   Network (888), Audacy (391), Blue Wire (335), Huberman Lab (98) and others. The tab has 110 rows
   (109 named), and every one of them is in Studio. So two of the tracker's three channels, MTN and
   HUB, have no licensor in Studio.
6. **What goes (§5):** the JSON store and everything that guards it, including the single-writer
   queue in tracker PR #14, which isn't deployed. Also the activity cap, the polling live-update loop,
   the ID counters, the mock schedules, the operator list and the tracker's own Studio API client.

Order of work (decided 2026-12-08):

1. Merge tracker PR #14 now, separately from this design.
2. Fix the Type writer in the ingest platform (tconnet/swerve-ingest-platform#15).
3. Add the missing licensors to the Master Tracker.
4. Settle Q1–Q4 with Javi.
5. Only then migrate, into **Javi's** project: one database, or it isn't a merge. Your Supabase
   project stays the development project.

Migrating earlier would leave a third of the tracker's items with no title to join to.

---

**Update 2026-12-14.** Javi's direction after the meeting: integrate **titles going forward**
through Studio's ingest API, and defer the full Master Tracker import until the schema settles.
That changes step 5 and the pipeline's last stages. See [§7](#7-titles-going-forward-the-studio-ingest-api-flow).

## 0. Sources, and corrections to the brief

| Read | Version |
|---|---|
| Studio migrations | `origin/main` (16 files, through `20261208170000_title_platform_status`) |
| Tracker source | Mac mini `~/services/swerve-ingest-platform/apps/ingest-tracker`, the live service `local.ingest-tracker` at `689306a` |
| Tracker data | live `~/ingest-tracker-data/data/db.json`, read-only, 2026-12-08 ~23:00Z (version 7095) |
| Tracker PR #14 (watch + single-writer) | `tconnet/swerve-ingest-platform#14`, open when this was written; merged and deployed 2026-12-08 as `e5f13c8` (see STATUS.md) |
| Ledger schema, Titles writer, failure reporter, media retention | Mac mini `~/Dev/swerve-ingest-platform` at `07f9c73` (`mini_ingest_contract.py`, `tracker_titles.py`, `tracker_failures.py`, `media_retention.py`) |
| Master Tracker | Titles, Series and Licensors tabs via the Sheets API, 2026-12-08 ~23:00Z |
| Studio data | your Supabase project after today's import: 5,434 titles, 284 series, 109 licensors |
| Context | swerve-home wiki (`ingest`, `power-recovery`, `mrss-publishing`, `ledger-contract`, `cue-semantics`, `cut-points`, `master-tracker`), swerve-unattended `phase-0-findings.md` (F-010, S-001), ops-records `STATUS.md` |

Corrections to the brief:

- **The live tracker has no single-writer lock or mutation queue.** `db.js` at `689306a` re-reads
  the file by mtime and writes with temp+rename, with no lock at all. A two-process test on
  2026-12-07 lost 19 of 100 updates. The pid-file guard and in-process queue are on PR #14, which
  is open. Recommendation: merge PR #14 now anyway, because the merge described here is weeks away
  and the live tracker loses writes today.
- **Work items, stage events and holds are ledger tables, not tracker data.** The tracker only sees
  their shadow, as failure reports. They are covered in §2 and §3 as a mirror.
- **Don't use the sheet's grid size as a row count.** The Licensors tab has **110** rows, not 3,376.
  3,376 was read off the sheet's grid metadata, which counts allocated rows, not populated ones. The
  same misreading produced "~9,000 titles"; the real number is 8,518 validated rows (9,450 populated
  rows, of which 932 have no GUID or Title). Count populated rows from the values instead.
- **Rows the importer never considers:** 932 of the Titles tab's 9,450 rows have no Title GUID or no
  Title, and are skipped silently before validation. The 8,518 is what is left after that.

## 1. Field-by-field mapping

Ownership after the merge: **Studio** means Studio already owns it and the tracker stops storing
it. **Feed** means observed from the MRSS feed and never edited. **Frequency** means observed from
Frequency Studio. **Tracker** means human or derived workflow that moves to the new tables.
**Drop** means it goes away.

### Items (`db.ingests[]`, 1,511 rows) → `ingest_items`, with titles joined by `ingest_items_resolved`

| Tracker field | Live usage | Goes to | Owner after | Note |
|---|---|---|---|---|
| `id` (`ING-0001`) | all | `ingest_items.legacy_id`, new `id` identity | Tracker | kept so old links and activity resolve |
| `guid` | all, all UUID-shaped | `ingest_items.feed_guid` (text) | Feed | joins `titles.id` when it is a plain UUID. Text because of suffixed GUIDs (#3) |
| `channelId` | swerve 623, meidas 884, huberman 4 | `ingest_items.channel_id` → `ingest_channels` | Tracker | MRSS lanes; `schedule_slug` links them to `lib/schedule-time.ts` channels |
| `source` | all `feed` | `source` | Tracker | |
| `youtubeUrl` | all | `youtube_video_id` | Feed | store the 11-character ID, not the URL |
| `title` | all | **`titles.title`**, with `feed_title` as fallback | **Studio** | duplicate |
| `series` | all | **`series.name` via `titles.series_id`**, with `feed_series_title` as fallback | **Studio** | agrees on 1,479 of 1,482 |
| `season`, `episode` | all | **`titles.season_number` / `episode_number`** | **Studio** | agree on 1,481 and 1,480 of 1,482 |
| `rating` | `TV-G` 1,112, `tv-g` 399 | **`titles.rating`** | **Studio** | agrees on all 1,482, ignoring case |
| `durationMin` | all | **`titles.duration_minutes`**; `feed_duration_seconds` kept | **Studio** | within 1 minute on 1,480 of 1,482 |
| `description`, `keywords` | all | **`titles.synopsis` / `tags`** | **Studio** | dropped from the item. The pipeline writes them into the sheet already |
| `category` | `News/Politics` 728, `Sports` 586, … | **not stored** | Drop | it is the feed's `media:category`. The pipeline wrongly writes it into **Type** (§4) |
| `assetName` | all | `feed_asset_name` | Feed | |
| `cuepoints` (ms) | all | `feed_cue_points_ms` | Feed | what the feed published. It is not the title's canonical cue record (see §6, Q3) |
| `ingestedAt` (feed `pubDate`) | all | `feed_pub_date` | Feed | |
| `feedModifiedAt`, `firstSeenAt`, `lastSeenAt` | all | same names | Feed | `first_seen_at` drives the watch |
| `mediaExpiresAt` (PR #14) | — | `media_expires_at` | Feed | the signed URL is never stored, as in PR #14 |
| `frequencyVideoId`, `frequencyStatus`, `frequencyPrograms`, `frequencyAdBreaks`, `frequencyAvailableAt`, `frequencyThumbUrl`, `frequencyImageUrl`, `frequencyCheckedAt` | 1,508 (3 not synced yet) | `frequency_videos`, keyed by feed GUID | Frequency | **partial duplicate:** `title_platforms` (platform `frequency`) already has `in_frequency`, and `platform_ref` can hold the video ID (§6, Q6) |
| `updatedInMT`, `masterTrackerRow`, `masterTrackerCheckedAt`, `masterTrackerOptOut` | 1,479 ticked; row on 1,479 | `title_record_confirmed`, `title_record_opt_out`; **row dropped** | Tracker, then derived | becomes "has a `titles` row" (`has_title_record`). Sheet row numbers move all the time (wiki `master-tracker`), so storing them is meaningless. **Can't be derived until §4 is fixed**: 450 items are in the sheet but rejected, and would read as missing |
| `status`, `taskType`, `autoCompletedAt`, `autoReason`, `autoCompleteOptOut` | New 1,079 / Done 432 (all auto) | same | Tracker | the reconcile rule (ad breaks → program → title record → Done) stays in app code |
| `programCreated` | 547 true (all from Studio) | `program_created` | Tracker | sticky, as today |
| `priority` | all `Medium` | `priority` | Tracker | never changed in live data |
| `assignee` | **all null** | `assignee_id` → `users` | Tracker | never used |
| `requestor`, `dueDate`, `programId`, `tags` | **all empty** | **not carried over** | Drop | §6, Q8 |
| `notes`, `operatorNotes` | **all empty** | kept | Tracker | cheap, and the obvious place for operator context |
| `ingestWatch` (PR #14) | — | `watch_state`, `watch_since`, `watch_evaluated_at` | Tracker (derived) | evaluated in SQL, §2 |
| `createdAt`, `updatedAt` | all | same, plus `updated_by` | — | |

### Everything else in `db.json`

| Tracker | Live | Goes to | Note |
|---|---|---|---|
| `channels[]` (3) | 3 | `ingest_channels` | not the same thing as Studio's linear channels (`CHANNELS` in `lib/schedule-time.ts`). Huberman has no linear channel there |
| `operators[]` (Duline, Javi) | 2 | **`public.users`** | already modelled in Studio, with roles. The tracker's operator colour is UI-only |
| `failures[]` | 197 (30 open) | `ingest_failures` + `ingest_failure_reports` | the live data never has a `guid` on a failure, so the dedupe falls back to channel, title and stage |
| `activity[]` | capped at 1,000 | `ingest_events` (uncapped) | |
| `schedules` (mock lineups) | **1 slot** in total | **drop** | Studio's Schedule page reads Frequency's real EPG and schedule API |
| `meta.next*` counters | — | identity columns | |
| `meta.lastStudioSyncAt`, `lastMasterTrackerSync*` | — | `ingest_events`, plus a sync-status row if the UI wants one | |
| `meta.thumbBackfill*` | — | drop | backfill cursor |
| `config.json` knobs (`backlogDays`, `doneRequiresMasterTracker`, watch thresholds) | — | `ingest_settings` | secrets (Frequency login, Sheets key, tokens) are **not** data. They go in Studio's env |

## 2. Proposed new tables

Five files in [`proposed-migrations/`](proposed-migrations/), numbered after `main`'s latest migration:

| File | Adds | Covers |
|---|---|---|
| `…100000_ingest_channels_and_items.sql` | `ingest_channels`, `ingest_items` | work items as the *tracker* means them: one per feed item, with workflow and watch state |
| `…100100_frequency_videos.sql` | `frequency_videos` | **Studio video IDs and program counts**, keyed by feed GUID, with `missing_since` for rechecks |
| `…100200_ingest_failures_and_events.sql` | `ingest_failures`, `ingest_failure_reports`, `ingest_events`, `ingest_report_failure()` | the failure inbox, idempotent for outbox replays, and the activity log |
| `…100300_ledger_mirror.sql` | `ledger_work_items`, `ledger_stage_events`, `ledger_replication`, view `ledger_holds` | **work items, stage events and holds**, as a read-only, append-only mirror of the ledger |
| `…100400_ingest_watch_views_and_access.sql` | `ingest_settings`, `ingest_evaluate_watch()` on `pg_cron`, view `ingest_items_resolved`, role `ingest_mini` | **mrss-ingest-watch states**, title resolution, least-privilege access for the Mac mini |

Choices worth knowing:

- **No foreign key from items to titles.** A feed item exists before its title row does (publish →
  Titles outbox → sheet → import), and 479 of today's items (32%) have no title row at all. The view
  joins on the GUID instead.
- **`feed_guid` is text, not uuid**, on both `ingest_items` and `frequency_videos`. That sidesteps
  issue #3 for the tracker's purposes, whatever is decided for `titles.id`.
- **The mirror doesn't copy the ledger's enum CHECKs.** If the ledger adds a stage, a CHECK in
  the mirror would stall replication. The ledger validates its own data. The mirror keeps
  identity constraints (keys, uniqueness), is append-only for events, and uses a deferred FK so one
  batch can carry a work item and its events in either order.
- **The watch runs in the database** (`pg_cron`, every 15 minutes), the same way the repo's
  heartbeat job runs. It keeps working while the Mac mini is down, which the tracker on the mini cannot.
- **`ingest_report_failure()` is the only way failures come in.** It's one upsert on a partial
  unique index, deduplicated by report ID. That replaces the read-modify-write in `db.js` and the
  queue in PR #14.

**Validated** (not applied): all five files apply cleanly on top of `main`'s 16 migrations in
an in-memory Postgres (PGlite 0.6.3), with Supabase's roles, `auth.users` and `pg_cron` stubbed.
19 behaviour checks pass:

- the watch thresholds, the minimum age, backfill suppression, idempotence, warn→alert keeping
  `since`, and a video ID clearing the state;
- failure dedupe and replay, and recurrence after resolution;
- the mirror's deferred FK, append-only rule and acceptance of unknown stages;
- `ingest_mini`'s privileges.

**Not exercised:** RLS policies (PGlite runs as superuser), real `pg_cron`, and Supabase's role setup.

## 3. The central question: what can be remote, what must stay local

### The rule

**Nothing the pipeline needs in order to make progress may depend on Postgres.** Ingest runs on
one machine that has had four unclean restarts in ten weeks (F-010), that comes back with the
drive bay dark after a mains outage (F-009), and that is meant to keep ingesting onto Swerve-Fast
while that happens (S-001). Studio's database is a Supabase project, a third party reached over the
internet. The repo's heartbeat migration says it is on the free tier and needs a daily `pg_cron`
write just to avoid being paused. Adding a
dependency on it to the pipeline would add a failure mode that ingest doesn't have today.

### What the pipeline actually touches

Read from the code at `07f9c73`:

| Touchpoint | Direction | Today | After the merge |
|---|---|---|---|
| **Ledger** (`work_items`, `stage_events`, receipts, reservations, discovery checkpoints, outbox state) | read/write, inside every stage | local SQLite, contract-versioned | **stays local and authoritative.** A one-way mirror goes to Postgres |
| `tracker_failures.report_failure` / `resolve_for` (`staged_worker.py:443,457`) | write | HTTP to `127.0.0.1:4321`, best effort, 3 s deadline, **no queue: lost if the tracker is down** | write to a **local outbox file**, drained to `ingest_report_failure()` when reachable, idempotent by report ID |
| `media_retention.tracker_frequency_status` | **read**: one of two proofs that Frequency has an episode before local media is deleted | `GET /api/ingests`; any error → `{}` → only ledger confirmations count (fails closed) | read `frequency_videos` as `ingest_mini`. It still fails closed, so while Postgres is unreachable retention defers deletions (R4) |
| Titles outbox (`tracker_titles.py`) | write to the Google Sheet | local outbox with a flock | unchanged. It writes the sheet, not the tracker |
| MRSS feed write | write to S3 | — | unchanged. The tracker only *reads* feeds |

So the tracker sits **off** the pipeline's critical path today. One read touches a deletion
decision, and it already fails closed. The design keeps it that way.

### Classification

| Data | Lives in | Why |
|---|---|---|
| Ledger: work items, stage events, holds (`state='held'` + `hold_reason`), receipts, identity reservations, checkpoints, where each artifact actually lives (S-001 requirement 1) | **Local only, authoritative** | written in the same step as the work. Needed offline. Its schema changes are class 1/2 contract migrations (wiki `ledger-contract`) that a remote copy must never hold back |
| The same, as `ledger_work_items` / `ledger_stage_events` / `ledger_holds` | **Remote mirror, read-only** | for visibility in Studio. Lag is fine. `ledger_replication.last_pushed_at` makes staleness visible, and `runtime_mode` shows when S-001 fallback is on |
| Failure reports from the pipeline | **Local outbox → remote** | the outbox lives on the runtime volume next to the ledger, so a report is never lost to an outage. Today one *is* lost if the tracker is down |
| Feed observations (`ingest_items` feed columns), Frequency observations (`frequency_videos`), watch state | **Remote, authoritative** | observations of cloud systems (CloudFront feeds, the Frequency API). The syncs can run anywhere, so they run in the cloud (Studio's server, which already has a Frequency client in `lib/frequency.ts`, or `pg_cron`) and keep running when the mini is down |
| Workflow (status, task type, assignee, notes), failure triage, activity, settings | **Remote, authoritative** | human data. Nothing in the pipeline reads it |

### Outage walk-through

| Scenario | Ingest pipeline | What Studio shows | What is lost |
|---|---|---|---|
| **Supabase unreachable or paused, internet up** | runs normally: ledger local; failure reports queue in the outbox; retention defers | nothing, or a stale page | nothing. The outbox drains on recovery and the mirror catches up from its cursor |
| **Internet down at the mini** | local stages continue on items already downloaded. Download, upload and publish wait, as they do today | stale mirror (`last_pushed_at` old). The cloud feed and Studio syncs keep running and see nothing new | nothing |
| **Mini down: unclean restart, no login, bay dark (F-005/F-009/F-010)** | down, as today | **better than today:** the tracker is no longer on the mini, so the dashboard stays up, the watch keeps evaluating feed items already published, and the mirror's age shows how long the mini has been silent | nothing |
| **S-001 scratch fallback active** | runs on Swerve-Fast. The ledger records the real locations | `runtime_mode = scratch_fallback` from the replicator | nothing. Alerting for the fallback must not depend on Studio (S-001 requirement 4) |
| **Postgres up, mini's outbox file damaged** | runs | failures for that window are missing | the reports. Mitigation: the outbox uses the same atomic-JSON pattern as the Titles outbox |

**The design is wrong if any of these appear:** a stage that awaits a Postgres call, a ledger
write that has to succeed remotely first, or a retry loop in the pipeline that blocks on the
tracker. None of the proposed tables needs one.

## 4. The constraint mismatch

### Numbers

These come from re-running the importer's exact rules row by row on the 2026-12-08 sheet.

| | Rows |
|---|---|
| Titles tab | 9,450 |
| skipped before validation (no Title GUID or no Title) | 932 |
| validated | 8,518 |
| **rejected** | **3,084 (36.2%)** |
| — failing exactly one rule | 2,834 (92%) |
| — failing two rules | 250 |
| imported | 5,434 |

| Rule | Rows failing | Only this rule | Who's wrong | Detail |
|---|---|---|---|---|
| Synopsis > 250 chars | 1,414 | 1,181 | **Studio, too narrow** | 1,232 of them also have a valid short synopsis. The long synopsis is the full description; 250 is a delivery limit for some platforms, applied at storage. Prof G 615, UFA 177, Don Lemon 168. Lengths: 251–300: 207; 301–500: 690; 501–1,000: 399; over 1,000: 118 |
| Rating not in list | 1,044 | 1,007 | **Studio, too narrow** (mostly) | `NR` 1,034, a real rating for unrated combat events (LFA 496, Dentsu 163, Anthem 84, Inverleigh 72). `TV-MA` 2 and `R` 2 are real ratings, so is carrying them a policy question? `PG-13` 6 is a **sheet spelling** of Studio's `PG13` |
| Type not in Movie / Series / Event / Live Event | 451 | 450 | **The sheet is wrong, and a machine writes it** | `Sports` 223, `News/Politics` 186, `Politics` 35, `Sports/Football` 6, `Podcast` 1. **450 of 451 are rows the ingest pipeline wrote:** `tracker_titles.py:207` maps column C (Type) to the episode's feed `category`. These are exactly the 450 tracker items Studio rejects |
| Ad Breaks Frames notation | 382 | 190 | **Studio, and an open decision** | 2,436 tokens are `HH:MM:SS:FF`. That is the format the **2026-12-04 ingest meeting chose** (wiki `cue-semantics`), and Studio's `;FF` drop-frame-only check rejects it. 93 are `HH:MM:SS.mmm`. 17 are `;FF` with FF from 41 to 94, which can't be frames at 30 fps and look like hundredths (sheet ambiguous). UFA 299 rows. The wiki's spec is to store ms + frame rate + drop-frame flag |
| Sling Category | 28 | 1 | sheet | `Podcast` versus `Podcasts` |
| Series GUID not a UUID | 7 | 1 | sheet | consecutive autofill (`…ea10`–`…ea14`, `…e23e10`/`e23e11`), being fixed in the sheet separately |
| Genre | 4 | 1 | sheet | `sport`, where the Roku list has `sports` |
| Short synopsis > 110 | 2 | 1 | sheet | 111–120 chars |
| Sling ID | 1 | 1 | sheet | a `#ERROR!` formula result |
| Title GUID not a UUID | 1 | 1 | **Studio's model** | the deliberate re-ingest suffix (#3) |

**How much each decision recovers** (rows whose every failure is covered):

| Relax | Rows recovered |
|---|---|
| Rating only | 1,007 |
| Type only (fix the writer and the 450 rows) | 450 |
| Type + Rating | 1,457 |
| + Synopsis | 2,659 |
| + Ad Breaks | 3,041 (98.6% of rejections) |

### Licensors: the 2,111 are mostly missing, not mismatched

Every licensor name on the 5,434 imported titles, classified against `public.licensors`:

| Match | Titles |
|---|---|
| exact | 3,322 |
| **no licensor of that name or anything close** | **2,047** |
| the sheet uses the licensor's *code* (`Vox`, the code of `Vox Media`) | 44 |
| substring (`Locked On` → `Locked On Podcast Network`) | 18 |
| case only (`Newsgirls` → `NewsGirls`) | 2 |
| blank | 1 |

44 + 18 + 2 + 2,047 = **2,111**, the importer's count.

The 2,047 name 28 distributors that are not in the Licensors tab: Meidas Touch Network
888, Audacy 391, Blue Wire 335, Huberman Lab 98, Jomboy Media 89, College Sports Co 68,
FloSports 36, Bleav 35, Infront Sports 23, Ultimate Pool 23, Poker Go 14, and 17 more with 1–7
titles each.

The tab has 110 rows, and all 109 named licensors are in Studio. **Looser matching would recover
64 rows, not 2,111.** The rest need licensors added. The licensors migration's own comment already
says the tab is incomplete ("~33 licensor names not listed there").

Studio's own Schedule page uses `primaryLicensor: "Meidas Touch Network"` for the Meidas channel,
which is a licensor that doesn't exist in its database.

### What this means for the merge

1. **Studio's rules have to describe the business before the tracker can join to them.** Today
   32% of tracker items (479 of 1,511) have no title row: 450 rejected for Type, and 29 MTN items
   not in the sheet yet. Every derived fact the tracker would take from Studio would read as missing
   for them: has a title record, series, rating, licensor.
2. **One fix is ours and independent of Javi** (tconnet/swerve-ingest-platform#15):
   `tracker_titles.py` must stop writing `category` into Type. It should write `Series` (SST/MTN items are episodes of a show; the 1,032 other
   pipeline rows in the sheet carry `Series` or `Event`). Then the 450 rows need correcting. Those are
   machine-written values, not a deliberate convention like the GUID suffixes.
3. **The rest are Javi's decisions on shared tables** (§6, Q1–Q4). The data suggests widening Rating
   to allow `NR`, moving the 250-character synopsis limit to delivery-time validation, and revisiting
   the ad-break storage format. On that last one, Studio's constraint contradicts both the 12-04
   meeting and the wiki's storage spec.
4. **Licensors: a Master Tracker gap, not a Studio one.** The 28 missing licensors, including
   Meidas Touch Network (888 titles, one of our own channels), Audacy, Blue Wire and Huberman Lab,
   are absent from the Licensors tab. Trey owns that fix, whatever Javi decides. Aliases for `Vox`,
   `Locked On` and `Newsgirls` are Q5.

## 5. What the merge makes obsolete

| Goes | Why it existed | Replaced by |
|---|---|---|
| `db.json` and the mtime-cached `read()`, temp+rename `writeRaw()` | the store was a file | Postgres |
| **PR #14's single-writer design:** the server pid file, the in-process mutation queue, MCP stdio routing writes over loopback, refusing direct file writes. Also the two lock-file designs abandoned before it (`292867b`, `5b909b8`) | many processes, one file, no transactions | transactions. `ingest_report_failure()` and the watch are each one atomic statement or function |
| The `version` counter and the 700 ms poll that drives SSE | detecting another process's write to the file | Supabase Realtime or `LISTEN/NOTIFY` on the ingest tables |
| `meta.nextIngest` / `nextFailure` / `nextSlot` / `nextActivity` | ID allocation in a file | identity columns (`legacy_id` kept for old references) |
| The 1,000-entry activity cap | file size | none. `ingest_events` is indexed by time |
| Daily `db-YYYY-MM-DD.json` backups with 14-day pruning | the only backup of the file | **database backups, but see R2:** check what the free plan includes before relying on it |
| Mock schedules (`schedules` and the five schedule MCP tools) | planning lineups before Studio had a schedule | Studio's Schedule page (Frequency EPG + Studio API). One slot is in use |
| `operators` and `add_operator` | the tracker had no users | `public.users` with roles |
| Token, read-only token, loopback trust in `index.js` | a LAN service with no accounts | Supabase Auth. The mini uses `ingest_mini`, not a shared token |
| The tracker's own Frequency Studio client and login (`server/frequency.js`) | needed Studio data | Studio's `lib/frequency.ts`, one client |
| `backend.js` local-file/remote-HTTP split; `scripts/connect.sh` | MCP needed to reach a file on another Mac | one API |
| `masterTrackerRow`, and **later** the Sheets GUID reader (`mastertracker.js`, its service account) | "is it in the MT?" | `has_title_record`. **Only once §4 is fixed.** Until then keep the reader, or 450 items read as missing |
| `config.json` thresholds | — | `ingest_settings` |

**Not obsolete:** feed parsing (`feeds.js`, including SigV4 expiry derivation), the reconcile rule,
the watch rule (moved to SQL), the failure inbox and its dedupe rule, and the read-only MCP surface
Muse uses (it needs a new home, R5).

## 6. Risks and open questions

### Needs Javi's agreement (shared tables or his repo)

- **Q1 Rating:** add `NR`? `TV-MA`/`R`? Normalise `PG-13` → `PG13` in the importer? (1,044 rows)
- **Q2 Synopsis:** drop the 250 limit at storage and check it per platform at delivery? (1,414 rows)
- **Q3 Ad breaks:** `titles.ad_break_frames` accepts only drop-frame `;FF`, but the team standard
  is `HH:MM:SS:FF`. The wiki spec is ms + frame rate + drop-frame flag, and ad breaks and cut points
  need splitting (wiki `cut-points`). Converting colon to semicolon is **not** a punctuation fix:
  drop-frame counting differs. (382 rows)
- **Q4 Type:** keep the four values? Fixing the writer covers 450 of 451 rows, so the enum can stay.
  But SST/MTN podcasts may want a `Podcast` type. Sling Category already has `Podcasts`.
- **Q5 Licensor aliases:** how should `Vox` (a code), `Locked On` and `Newsgirls` map? The 28 missing
  licensors are not Javi's question: they are missing from the Master Tracker's Licensors tab, and
  Trey is adding them.
- **Q6 `title_platforms`:** should the Frequency sync maintain the `frequency` platform row? Its
  `updated_source` check (`app`, `api`, `vod`, `import`) has no value for a sync. `title_platforms`
  also needs a title row, which suffixed GUIDs and rejected titles don't have.
- **Q7 Issues #1 and #3** stay open. Nothing here depends on #1. For #3, `feed_guid` is text on purpose.
- **Q8 Unused workflow fields** (requestor, due date, program ID, tags, all empty): carry them over or not?
- **Q9 New writer:** the mini gets a database role (`ingest_mini`) in Javi's project. It is least
  privilege, never holds the service-role key, and can't change tracker or title data.

### Decided

- **Q1 Rating (2026-12-14, Javi and Trey):** the allowed list stays as it is. No `NR`, no `R`,
  no `TV-MA`. The 1,034 `NR` rows and the 4 `TV-MA`/`R` rows need a rating in the sheet; `PG-13`
  is normalised to `PG13` by the importer.
- **Q2 Synopsis (2026-12-14):** a cap stays. 250 unless 500 is worth it: a 500 cap would clear 919
  of the 1,442 over-length rows (63%); 523 would still be over. Shorten the rest in the sheet.
- **Q3 Ad breaks (2026-12-14):** store milliseconds plus the **source video's frame rate**,
  captured at ingest. QC keeps pasting Frequency's frames (29.97/30); the front end converts.
- **Issue #3 (2026-12-14):** `titles.id` stays a canonical UUID; a suffixed re-ingest GUID lives in
  a separate table or flag.

- **Q10 Target project:** Javi's, after Q1–Q4 are settled. Studio already lives there, and one
  database is the point. Trey's project stays the development project.
- **Q11 The 3,376 figure** was grid metadata, not populated rows (see §0). The tab has 110 rows.
- **Tracker PR #14** merges now, independent of this design. The live tracker loses concurrent
  updates (19 of 100 in a two-process test).
- **The Type writer bug** is filed as tconnet/swerve-ingest-platform#15, independent of the merge.

### Risks

- **R1 Free-tier pausing.** The project exists on a heartbeat. The design tolerates an outage, but
  a paused project means a dark dashboard and a growing outbox until someone notices.
- **R2 Backups regress.** Today: 14 daily JSON copies on the mini, plus the runtime volume's
  Backblaze cover. Check what the Supabase plan backs up before switching, or add a scheduled
  `pg_dump` of the `ingest_*` tables.
- **R3 Dual sources during cutover.** While both the tracker and Studio run, workflow edits can land
  in both. Plan: import `db.json` once (keeping `ING-`/`FAIL-` IDs), make the tracker read-only, then
  switch the syncs. Keep the last `db.json` for rollback.
- **R4 Retention defers while Postgres is down.** That is safe (fails closed), but disk on the
  runtime volume and Swerve-Fast fills meanwhile. It interacts with S-001's capacity question.
  Ledger confirmations still count, so this only bites for episodes with no ledger confirmation.
- **R5 Muse's read-only MCP** points at the tracker's `/mcp` over the tailnet. It needs an equivalent
  on Studio, or the tracker kept as a read-only façade, or Muse loses its 9 tools.
- **R6 Ledger detail in the cloud.** `stage_events.detail_json` can hold paths and error text. The
  replicator must sanitise it (`tracker_failures.sanitize`) or allowlist keys before pushing.
  Otherwise signed URLs or tokens could leave the machine.
- **R7 Replicator as a new service on the mini.** It is another launchd job: plist drift, alerting
  and deploy approval all apply. It has to read the ledger read-only (`mode=ro`) and never take a
  writer lock, or it could interfere with ingest. The ledger contract's no-write-on-open rule
  applies.
- **R8 The watch moves with the feed sync.** If the feed sync stays on the mini while the watch
  runs in the cloud, `first_seen_at` stops advancing during a mini outage. Run both in the cloud, or neither.

## 7. Titles going forward: the Studio ingest API flow

Written 2026-12-14 from the meeting, Javi's `docs/API.md` and `lib/frequency-feeds.ts` at
`origin/main` `f076df0`, and the mini's pipeline at `853a1a1`. Nothing here is built yet.

### What Javi has

- **`POST /api/titles`** (Bearer `STUDIO_API_KEY`; one title, or a list of up to 50 with a
  per-item status and HTTP 207 when some are refused). Fields match the Master Tracker columns.
  `id` is an optional Title GUID; `synopsis` ≤ 250, `short_synopsis` ≤ 110; `rating` from the
  allowed list; `ad_break_frames` as `HH:MM:SS;FF`; `duration_minutes` read from the MP4 header in
  Wasabi when missing; `asset_filename` and `file_path` generated with the Master Tracker formulas
  when missing; `sling_id` generated when missing.
- **Files are checked in Wasabi before anything is saved.** Video, captions and thumbnail must end
  up at `<file_path><asset_filename>.mp4/.srt/.jpg`; found elsewhere in the licensor's folder they
  are moved there. Any file missing → **400** naming each, nothing saved. The same key convention the
  pipeline already uploads to (wiki `ingest`, "Archive keys").
- **`send_to_frequency: true`** adds the title to its licensor's primary channel feed
  (`licensors.primary_channel_id` → `channels`), sets the title's Frequency status to "In MRSS
  feed", and republishes that feed. Refused when the licensor has no primary channel or the
  channel's feed isn't run by Studio (`channels.feed_enabled`). `POST /api/titles/:id/frequency`
  re-sends an existing title; the docs say it "just republishes", so it is safe to repeat.
- **One feed per channel**, `channels.feed_file`, in the same S3 prefix as the mini's feeds. Today
  only `don-lemon-channel.xml` is Studio-run. `meidastouch-network.xml` and `swerve-sports-talk.xml`
  are registered with `feed_enabled = false` ("still written by Trey's job"). Feeds carry 7-day
  signed Wasabi links, so a Vercel cron republishes them daily. The feed's `<guid>` is the title id.
- **The write is a plain `PutObject`.** No ETag, no read-back. The mini's publisher does a
  conditional put with read-back verification and receipts. These cannot share a file.

### What changes in the pipeline, and what doesn't

| Stage (today) | For a Studio-run channel |
|---|---|
| `download` … `package` | unchanged, local |
| `upload` (Wasabi assets) | unchanged, and it must land files at the key Studio expects, so Studio verifies in place and never moves a video |
| `mrss_publish` (mini writes the channel feed, conditional put, read-back, receipts) | **replaced by `studio_submit`** (below). Studio writes the feed |
| `frequency_ingest` (observe that Frequency has the item) | unchanged: still observed, by the tracker's Frequency sync |
| `tracker_sync` (Master Tracker Titles outbox) | **kept for now.** Javi still has the Master Tracker written for his titles too. It goes when the sheet stops being operational, a separate decision |
| MRSS title/description corrections (`production_publisher.py`) | become `PATCH /api/titles/:id` plus a re-send. Not in the first cut |

The ledger stays local and authoritative. `studio_submit` is an outbox stage, the same shape as
the Titles outbox (`tracker_titles_worker.py`): an entry file per title under the runtime root,
atomic JSON, a writer lock, bounded exponential retry (60 s × 2ⁿ, capped at 1 h, 12 attempts, then
terminal). Enqueueing is a local write inside the `upload` success path. The HTTP call happens only
in the outbox worker, so **no pipeline stage ever awaits Studio.** Each attempt writes a
`stage_events` row (`running` → `succeeded` / `failed`); the terminal failure goes through the
existing failure report to the tracker, so an operator sees it.

### The call

One title per request, so each receipt is clean. `id` is the ledger's title GUID
(`episode_identity_reservations.title_guid`), which makes the call idempotent:

| Studio answers | Outbox does |
|---|---|
| 201 | `succeeded`; store the response as a receipt (`published_receipts`, kind `studio_submission`) |
| 409 "already exists (same id)" | a retry after a lost response: treat as created, then `POST /api/titles/:id/frequency` if `send_to_frequency` was wanted, because we can't know whether the first call sent it |
| 400 with missing files | `failed`, terminal, with the file list; the upload didn't land where Studio looks |
| 400 validation (synopsis > 250, rating not allowed, type, …) | `failed`, terminal. These are the Q1–Q3 rules now settled; the fix is in the profile or the metadata stage, not a retry |
| 5xx, timeout, connection refused | `pending`, retry with backoff. Request timeout 20 s, like the prototype |

Payload, from what the package already holds: `id`, `title`, `type: "Series"` (#15),
`series_id` (the reservation's series GUID), `licensor` (profile), `season_number` /
`episode_number`, `synopsis` and `short_synopsis` (the metadata stage's ≤ 110 synopsis for both
until a ≤ 250 long one exists), `rating` (feed, must be on the allowed list), `release_date`
(pub date), `country_of_origin`, `genres` (profile genre), `tags` (keywords), the three
`original_*_filename`s, `send_to_frequency: true`. `duration_minutes` is left out; Studio reads it
from the file.

### Prerequisites on Javi's side

1. **Ad breaks in milliseconds.** The API takes only `ad_break_frames` (`HH:MM:SS;FF`), and
   `buildFeed` converts frames back to ms for `frequency:cuepoints`. The pipeline has ms and the
   source fps. Converting ms → drop-frame timecode → ms is the lossy round trip Q3 rules out. So:
   `ad_breaks_ms` plus `source_frame_rate` on the API and on `titles`, and `buildFeed` emits the ms
   directly. Until then the pipeline sends no ad breaks, and the item lands in Studio without them.
2. **An "ad breaks already QC'd" flag** on the call, which Javi asked for, so pipeline items don't
   enter his QC Programs queue.
3. **Series must exist first.** `series_id` / `series` must match an existing Studio series. Series
   onboarding has to reach Studio before the first episode: `POST /api/series` from the same
   outbox, or by hand. Today it reaches the Master Tracker only (`add-series`).
4. **Suffixed re-ingest GUIDs.** Studio's feed `guid` is the title id, so a `-1` re-ingest can't be
   expressed yet. Per the meeting, a separate table or flag holds the feed GUID; until it exists,
   forced re-ingests stay on the mini's own feeds.
5. **A `source` on API-created titles** (`ingest-platform`), so Studio can tell pipeline titles
   from hand-entered ones. Small, and it makes the prototype panel's join exact.

### The trade-off, stated plainly

For a Studio-run channel, **feed publication becomes dependent on Studio being up** (Vercel plus
Supabase). Today the mini writes SST's and MTN's feeds itself, so an item reaches Frequency even
while Supabase is paused. After the switch, an item downloaded and uploaded during a Studio outage
waits in the outbox; Frequency sees it when Studio is back. Ingest doesn't stop, publication
pauses. The outage table in §3 gains a row:

| Scenario | Ingest pipeline | What is lost |
|---|---|---|
| **Studio API unreachable, internet up** | download, package and upload continue; `studio_submit` entries wait and retry | nothing, but new items reach Frequency late. The watch in the tracker (warn / alert / final) shows how late |

That is acceptable for Don Lemon and for a low-volume channel. Whether it is acceptable for SST
and MTN (708 and 991 items in the tracker) is the owner's call per channel, and nothing forces it:
those feeds can stay mini-written indefinitely, and Studio still gets the title through the same
call with `send_to_frequency: false`.

### Cutover, per channel

A channel's feed has exactly one writer. Switching one means, in a single deploy: flip
`channels.feed_enabled` on Javi's side, and remove the channel from the mini's `mrss_publish`
(a per-channel setting, `studio_submit_channels`, in `service.json`). Order:

1. Javi: prerequisites 1, 2 and 5 (3 and 4 can follow).
2. Mini: the outbox stage behind the per-channel setting, with a `--dry-run` that builds and
   validates payloads without sending, like `tracker-titles-replay --dry-run`. Tests on the
   pattern of the Titles outbox tests. Matrix pass before deploy (wiki `ingest`).
3. Against Trey's dev project with `send_to_frequency: false`. **Check first that the dev
   project's feed S3 settings don't point at the live `metaFiles/Frequency/` prefix**: `publishFeed`
   uploads wherever `FEEDS_BUCKET` says, and a dev republish must never touch a real feed.
4. First live channel: a low-volume one. Huberman Lab (4 tracker items), or a new channel.
   Not Swerve Combat: that feed is Replay-Automation's own lane.
5. SST and MTN last, if at all (see the trade-off).

### What this leaves of the merge plan

Steps 1–4 of the Summary stand. Step 5 splits: **5a**, titles going forward through the API
(this section), then **5b**, the full Master Tracker import into Javi's project once the schema
has stopped moving. The five proposed migrations stay proposals; the one-way mirror in the
prototype (`prototype_pipeline_state`) is still the only thing Studio reads from the pipeline, and
it stays read-only.
