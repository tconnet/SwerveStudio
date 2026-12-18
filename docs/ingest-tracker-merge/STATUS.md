# Ingest Tracker merge: status

Coordination notes for the work in [README.md](README.md). Newest first.
Each entry says what was run and what it returned. "Unverified" means not checked.

## 2026-12-17

### Direction: the whole Ingest Tracker moves into Studio, via a PR to Javi

Owner, 2026-12-17: go with a PR (not a deployed fork); all of the tracker's work goes to Studio and none of
it stays on the mini; less focus on the database/importer side. Superseded: the read-only mirror
(`prototype_pipeline_state`, `/pipeline-prototype`) and the §7 "titles via Studio API" flow are parked.
Read as: the *tracker* leaves the mini. The ingest pipeline itself (`ingest_service.py`) still runs there and
only reports into Studio. Confirmed by the owner 2026-12-17.

### Javi merged PR #4 into a new `developer` branch (seen 2026-12-17 evening)

`origin/developer` = `72f92c6` + merge `e6b4973` of `e6af601` (merge tree identical to our commit) + his
fix `dc35813`: `await connection()` in the Episodes filter layout, so its database read happens at
request time, not while prerendering at build. That was our bug: our local `next build` passed only
because `.env` was present and it read the dev DB at build. The other server components read the
session first (`requireUser`/`getCurrentUser` call `io()`), so they aren't affected. PR #4 itself still
shows OPEN against `main`; `main` is unchanged at `72f92c6`. Unknown: whether his database has the
migration yet, and whether `developer` deploys anywhere.

### Owner decisions on PR #4's two questions (2026-12-17)

- **Frequency login:** the tracker uses Javi's existing `FREQUENCY_*` login. Future option, not built:
  a separate tracker login (`INGEST_TRACKER_FREQUENCY_*`, falling back to Javi's), which would contain
  lockouts and password changes, and would split the rate limit only if Frequency counts it per login.
  Per login or per account is unknown.
- **No cron.** Syncs run when the tracker is opened, from Sync now, or via `POST /api/ingest-tracker/sync`.
  Overnight, nothing syncs until someone opens it.

### Pipeline patch for the cutover: written, NOT deployed

Local branch `tconnet/studio-ingest-tracker` `7769531` in `~/Dev/swerve-ingest-platform-mini` (worktree
`~/Dev/swerve-ingest-platform-studio-tracker`), cut from the mini's `codex/production-ingest-integration`
`55d9b53` (fetched read-only over Tailscale). Not pushed anywhere; the mini is untouched.
`INGEST_TRACKER_API=studio` points `tracker_failures.py` and `media_retention.py` at Studio's
`/api/ingest-tracker/*`; unset, behavior is unchanged. Tests 80/80 (71 + 9 new). Live round trip against
a local Studio on the dev project passed; test rows deleted. `test_staged_worker` and the two
package-failure suites show 3 errors with and without the patch (they need `/Volumes/Swerve-Fast`).
Hand-off prompt for a pipeline session given to the owner. Deploy waits for PR #4 to merge.

### PR opened: javirep/SwerveStudio#4 (owner approved, 2026-12-17)

Base `main` `72f92c6`, head `tconnet:tconnet/ingest-tracker-studio` `e6af601`. Owner confirmed the reading
below: the tracker leaves the mini; the pipeline stays there.

### PR branch built: `tconnet/ingest-tracker-studio` (`e6af601`)

Cut fresh from `origin/main` `72f92c6` (Javi's 4 commits since our last merge are included; no Deal ID
workaround, no importer, no §7 changes). Worktree: `../swervestudio-ingest-tracker`.
- Migration `20261217180000_ingest_tracker.sql`: new tables only. Applied to the dev project with
  Javi's `20261217120000` (`db push`, dev ref checked). The remote-only `20261214210000` was copied in for
  the push and removed again; it is not in the branch.
- Imported the live tracker read-only (`/api/state`, `/api/activity` over Tailscale): 1,883 episodes,
  441 failures (65 open), 1,000 activity entries. Not imported: 1 mock schedule slot.
- **Studio summary matches the live tracker's `/api/summary` on every count** (total 1,883, open 118,
  backlog 1,099, open failures 65, new in 7 days 220, unassigned 118, no program 56, no ad breaks 74).
- API write paths tested on dev with a `zz-test` record (add, duplicate skip, patch, validation errors,
  bulk, failure report + dedupe + resolve, delete). Test rows and their activity deleted afterwards.
- Feed sync against the real feeds: first run 3 min 10 s (every row refreshed: the export has no
  descriptions), then 8.4 s with 0 changes. Titles check ran. Unit tests 7/7; tsc, eslint, `next build` clean.
- Screenshots of every page and the title-page panel taken with a temporary dev user (deleted).

NOT verified:
- **The Frequency sync has never run in Studio.** Dev has no `FREQUENCY_*` variables. Code mirrors the
  mini's working search call; first real run will be on whatever environment has the credentials.
- **No timer.** Syncs start after a tracker page is served, or via `POST /api/ingest-tracker/sync`.
  Not added: `vercel.json` cron (a 15-minute cron fails deploys on Vercel Hobby; Javi's plan unknown).
- "Updated in MT" now means "a Titles Tracker title has this GUID", not the Google Sheet. Imported ticks
  are kept; on Javi's production the check is only as current as his titles.
- Assignees are Studio users (editor/admin). Nobody is assigned in the live tracker today, so nothing lost.

Cutover (after Javi merges; each step needs the owner's go):
1. Javi runs the migration and the import script with `--project <his ref>` and the two `setval`s.
2. Mini: point `tracker_failures.py` and `media_retention.py` at `/api/ingest-tracker/...` with the
   Studio API key (small patch; the paths and the key header differ from the mini tracker's).
3. Stop `local.ingest-tracker` on the mini; the `ingest-tracker` MCP tools then need a Studio-backed
   replacement (not built).

## 2026-12-16

### Prototype branch merged with Javi's main; dev project migrated

`tconnet/pipeline-prototype` now includes `origin/main` `188e50d` (merge `266e659`, no conflicts).
The dev project got Javi's ten pending migrations (`db push --include-all`; plain `db push` had
skipped them because they predate our own 12-14 migration). Frozen eval 10/10 afterwards; the demo
title and the panel read correctly under the new schema. Details in the prototype log.
Note for next time: after any of our own migrations, `db push` needs `--include-all` to pick up
older ones of Javi's.

## 2026-12-14

### Meeting with Javi, 2026-12-14 (from the transcript; it is auto-transcribed and garbled in places, so each reading below is marked)

Decided, as far as the transcript shows:
- **Q2 synopsis:** keep a cap. 250 stays unless raising it to 500 clears a lot of rows, which Trey
  would check; otherwise shorten the long ones (Claude can draft shorter versions). *Clear.*
- **Q1 rating:** no `R`, no `TV-MA`; the allowed list stays as it is. Trey will look at the 4
  TV-MA/R rows. `NR` was not added as far as I can read it ("the rating is the same"), which
  leaves 1,034 NR rows needing a rating in the sheet. **Owner confirmed 2026-12-14: no NR.**
- **Q3 ad breaks:** store milliseconds plus the **source video's frame rate**, captured at ingest
  (yt-dlp has it); Studio's back end can also read frame rate and duration from the Wasabi file at
  ingest. QC people keep pasting Frequency's frames (29.97/30) and the front end converts to ms.
  AI-suggested breaks are saved first and updated after QC. *Clear.*
- **Issue #3, suffixed GUIDs:** agreed. `titles.id` stays a canonical UUID; the suffixed feed GUID
  lives in a separate table or flag. Javi will check Frequency for dash-ones; he believes none are
  in the Master Tracker. *Clear.*
- **PR #2 and issue #1 (Deal ID):** not resolved; Javi didn't recall the PR, and Ariel's call cut
  the Deal ID discussion short. Trey shared the asks page. *Open.*
- **QC:** Javi wants the ingest API to accept "ad breaks already QC'd" so pipeline items skip his
  QC Programs queue, leaving that page for AI-suggested breaks. *Clear.*

Direction change, from Javi:
- Studio now has an **ingest API**. The flow he designed: download, prepare metadata, upload the
  files to Wasabi, then call the API. Studio checks the file exists in Wasabi (rejects the ingest
  if not), writes the title, and with a flag ingests it into Frequency and **rewrites the channel's
  MRSS feed** itself. One feed per channel; a licensor's `primary_channel_id` decides which.
- **His next step for us: integrate titles going forward through that API, not import the whole
  Master Tracker.** The full import waits until the schema settles ("doesn't make sense to bring
  all the master tracker if we're going to make more changes to the database").
- **Design consequence, not yet decided:** the mini's pipeline currently writes its own MRSS feeds
  and triggers Frequency ingest. Under Javi's flow those move into Studio, and the pipeline's last
  stage becomes a Studio API call. The invariant stands: that call must be an outbox-and-retry
  stage, so ingest keeps running when Studio or the network is down. The design README needs a
  section on this before the merge continues.
- Javi offered his Supabase project (`hofkamcnscdlbboayusm`) for shared development ("it says
  production but it's really development"). **Owner decision, 2026-12-14: keep using the dev
  project `inltgbnnccsinqvyygnr` for now.** Hard rule 1 stands: nothing writes to Javi's project.
  Revisit once the API-based flow exists and the throwaway prototype table is gone.
- Javi's scheduling tool (built in Claude: fixed blocks, flexible airings, shelf life, nightly check
  of the Frequency schedule) should eventually live in Studio.
- Trey: the Ingest Tracker merge "in the next couple of days".

### §7 built and run on real data: a pipeline title submitted into dev Studio

Owner: "just make the integration and let me see how it works." Both ends built on our branches;
nothing asked of Javi. Details and screenshots in the prototype branch's `program-log.md`.
- Mini: `studio_submit.py` outbox stage + service wiring, off by default, `tconnet/studio-submit`
  `0cc81db` (MacBook clone; not deployed). 40 tests pass.
- Studio (`tconnet/pipeline-prototype` `85da3c4`, fork): the API takes the pipeline's Wasabi keys and
  copies them into Studio's path (published keys never move), ad breaks in ms, `source`.
- One real MTN episode went through in 8 s: licensor, series and title created in the dev project,
  files copied, feed item built with ms cue points, title page shows the pipeline panel.
- **Conflict found and resolved:** the pipeline archives under YouTube-ID keys; Studio verifies at
  the Master Tracker formula path and searches only the licensor folder. Resolved by `source_files`
  + server-side copy, keeping the originals.
- Dev-only residue: Meidas feed enabled in the dev project; one licensor, series and title there;
  three duplicate objects in the real Wasabi bucket under the MT path.
- Open: fps not recorded by the pipeline (so `source_frame_rate` is null); genres not sent; the
  dev feed can't upload (no keys, by design); `-1` re-ingest GUIDs still refused (terminal
  `title_guid_invalid`) until the separate table exists.

### Design README §7 written: the Studio ingest API flow

From Javi's `docs/API.md` and `lib/frequency-feeds.ts` (`f076df0`) and the mini at `853a1a1`.
The shape: a `studio_submit` outbox stage replaces `mrss_publish` per channel, idempotent on the
title GUID, never awaited by a pipeline stage. Key facts behind it: Javi's publisher writes feeds
with a plain `PutObject` (one writer per feed file, so cutover is per channel); the API verifies
files in Wasabi at the key the pipeline already uses; ad breaks need `ad_breaks_ms` +
`source_frame_rate` on the API first (Q3), or the lossy round trip comes back. The trade-off is
stated: for a Studio-run channel, feed publication depends on Studio being up. Five prerequisites
for Javi are listed. Q1–Q3 and issue #3 moved to "Decided" in §6.

### Prototype: pipeline panel on the title page (`tconnet/pipeline-prototype`)

- `components/PipelinePrototypePanel.tsx`, rendered at the bottom of every non-archived title page
  by a one-line addition to Javi's `TitleDetailView.tsx`. Read-only. It shows the tracker status,
  priority and task, assignee, channel, Master Tracker tick, ingest watch, open failures, the
  Frequency video/program/status, ad breaks as `H:MM:SS.mmm` with a note that frames need the
  source frame rate (Q3), duration, dates, source file, and when the mirror last ran. Fails soft:
  an error or a missing record shows a one-line note, never breaks the page.
- `sync --tracker` now also reads `/api/failures` and attaches open failures by channel and title,
  the way the tracker dedupes them. Today 0 of 52 open failures matched any item: they are at
  pre-feed stages (metadata, download), so the tracker has no ingest for them yet.
- Verified on the running dev server against a real title (`002b696f…`, Warehouse Cricket, SST):
  Done, 1 program, 5 cue points, all fields populated. `tsc` and `eslint` clean.
- The frozen eval could not run: it starts its own `next dev`, and Next refuses while the owner's
  dev server holds the worktree ("Another next dev server is already running", PID 9110). Not a
  regression; to be re-run when that server is stopped.

### Dev project: brought up to Javi's schema (owner-approved)

The prototype worktree runs `origin/main`, whose Titles Tracker reads `public.platforms`, but
`inltgbnnccsinqvyygnr` was last migrated 12-07, so the page failed with "Could not find the table
'public.platforms'". With the owner's approval, `supabase db push` applied Javi's four pending
migrations to the dev project only (dry-run first; none came from the prototype branch):
`20261208170000_title_platform_status`, `20261209150000_channels_and_frequency_feeds`,
`20261209160000_channel_feed_publish_status`, `20261209200000_drop_titles_women`.
Result: 12 platforms, 60 statuses, 5 channels, and no `titles.women` column. The API sees all four
tables. Titles (6,150) and the prototype's rows (1,715) are unchanged.
**Consequence:** the merge branch's older importer still maps "Women", so future Master Tracker
imports must run from the `origin/main` importer (the prototype worktree), not this branch.

### Ingest Tracker: Swerve Combat feed: DEPLOYED, verified

- tconnet/swerve-ingest-platform#16 (requested by the Replay-Automation coordinator; owner said
  "deploy #16" in this session) merged as `1b60f0d`. Deployed 09:11 PST with
  `~/ingest-tracker-data/update-service.sh`: its checks passed, `db.json` was backed up to
  `data/backups/db-pre-update-20261214-091152.json`, and the service was restarted. Health reports
  `1b60f0d`.
- Live channels: swerve, meidas, huberman, combat (SC). The new channel is saved in `db.json`, and
  `check-channels.js` passes against the deployed code.
- The feed sync created 7 combat items (`ING-1704` to `ING-1710`). The Frequency Studio sync at 09:14
  matched all 7, each with a video ID and a program. Watch state ok on all 7, so no false alerts.
- Rollback: `git -C ~/services/swerve-ingest-platform reset --keep e5f13c8`, restart, and restore
  the pre-update `db.json`.
- Seen in the tracker's error log before the deploy (08:48): "Duplicate GUID in Master Tracker at
  rows 5626 and 5627". The first Master Tracker sync after the deploy succeeded. Not investigated.

### Dev project: Master Tracker re-imported

Owner said "go on the prototype". Ran `npm run import:mt` for licensors, then series, then titles
against `inltgbnnccsinqvyygnr` only, dry-run first:

| Tab | Written | Skipped |
|---|---|---|
| licensors | 110 | 0 |
| series | 285 | 54 (synopsis length 38, short synopsis 19, other) |
| titles | 6,148 | 2,663 (synopsis > 250: 1,186, rating: 394, ad-break format: 342, Sling Category: 29, Series GUID: 8, other) |

The skips are Q1–Q3 across the whole catalogue; Type no longer causes any. The importer does not
drop titles with an unknown licensor: it leaves `licensor_id` null. That applied to 2,756 titles.
The dev project now holds 6,150 titles.

### How the tracker joins Studio (the measurement behind the prototype)

| | 2026-12-10, before the re-import | 2026-12-14, after it |
|---|---|---|
| Tracker items | 1,599 | 1,710 (now including 7 combat) |
| With a Studio title | 1,032 (65%) | **1,681 (98.3%)** |
| Missing: Type-rejected before the fix | 505 | 0 |
| Missing: not in the Master Tracker yet | ~30 | 29 |
| With a licensor resolved in Studio | — | **7** (combat only) |

For the tracker's own items, Q1 (Rating "NR") and Q2 (250-character synopsis) affect 0 rows. Q3 is a
conversion: 1,254 items carry ad breaks in milliseconds. Q4 was our bug, now fixed. **The licensors
missing from the Master Tracker's Licensors tab are now the largest gap:** 1,674 of the 1,681 matched
titles have no Studio licensor.

### Prototype on real data: WORKING (`tconnet/pipeline-prototype` `6a17d16`, on fork)

- `sync --tracker <url>` mirrors the live tracker (read-only GET, through an SSH tunnel to the
  mini's localhost) into `prototype_pipeline_state`. It takes about 2 s for 1,710 rows, and a
  second run leaves exactly 1,710 rows.
- `/pipeline-prototype` shows totals, the reasons rows aren't fully in Studio, and a row per item:
  channel, status, Studio title, licensor, Frequency state and reasons.
  Screenshot: `docs/ingest-tracker-merge/prototype/screenshot-real-data-2026-12-14.png`. It was taken
  during the eval, so it includes 84 `PROTO-` fixture rows.
- The frozen eval (`180bd42`, 10 scenarios) still scores 10/10 with the real rows present.
- Not yet: the sync runs by hand from the MacBook, not on a schedule or on the mini. Licensor
  names for unlinked titles aren't shown, because tracker items don't carry one. `readView()` takes
  about 4 s.

## 2026-12-10

This entry supersedes the 2026-12-09 entries below wherever they disagree.

### Step 2: issue #15: DONE, closed

- The fix is live. The production branch carries it as `009f1b3` (same change as `8373ec7`), and
  `ingest_service` restarted 2026-12-09 15:53 PST. From then until the correction, the bad-Type
  count held at 505 and every new row was `Series`.
- The 505 rows were corrected by another session (swerve-ops-records `c21e585`, 16:25 PST); the
  owner had approved the correction. The backup with original values is
  `reports/issue15-type-correction-backup-2026-12-10.csv` in swerve-ops-records: 505 rows, 249
  `Sports`, 211 `News/Politics`, 39 `Politics`, 6 `Sports/Football`.
- Verified 16:30 PST against the live Titles tab: 0 rows with a feed category in Type; `Series`
  4,727. tconnet/swerve-ingest-platform#15 closed as completed, with that evidence.
- Left over, not #15: 1 `Podcast` and 2 blank Type values. They're not pipeline-written, so they're the owner's call.

### Production branch: leave it local (owner decision, 2026-12-10)

- It is not on one disk only. Backblaze has 7,568 upload records under the mini's
  `~/Dev/swerve-ingest-platform/.git`. The object for the production tip `009f1b3` was uploaded at
  `20261210003945` (`bz_done_20261209_0.dat`). There are 151 production commits and 164 across all
  branches on no GitHub ref.
- Owner first decided to keep it local, then, after the clean scan below, approved the push. Pushed
  2026-12-10 from the mini as the exact scanned commit (`853a1a1`). It was a fast-forward from
  `40c9e6b` (180 commits), not forced, and the repo has no workflows or webhooks. The mini's checkout
  was untouched (same branch and tip, clean). Production commits on no GitHub ref: 0. Nine commits
  on side branches are still local only (not asked).
- **Secret scan, run 2026-12-10 (owner-approved): no credentials found.** gitleaks v8.18.4, built with
  `go install` into `~/.local/gitleaks-v8.18.4/bin`, because Homebrew on this Mac needs a sudo
  chown. It ran with `--all --full-history`, redacted, over two clones:
  - the MacBook clone of the mini, refreshed first: 151 branches, tip `853a1a1`, 630 commits;
  - the GitHub clone: 31 branches, 526 commits, including the stash backup branch.

  Both gave the same 10 findings, 42 with merge diffs (`-m`). Every one is one of two known
  false positives, each checked by value without printing it:
  1. `AKIA` + `ABCD…P` inside `test_tracker_failures.py::test_redaction`, a fake planted to test
     the sanitizer;
  2. the Master Tracker's spreadsheet ID in test files. It's an identifier, not a credential, and
     is already hard-coded in `apps/ingest-tracker/server/config.js` on GitHub main.

  Targeted history searches found no PEM private keys, service-account `private_key`, Supabase
  `sb_secret_`/`service_role`, Slack, Anthropic or Google API keys, hard-coded passwords, or
  credential-named files (`.env`, `*.pem`, `service.json`, …). Not covered: untracked files on
  the mini (a push wouldn't include them) and credential formats no rule matches.
- Related, not a git problem: the Master Tracker is shared "anyone with the link: reader"
  (Drive permissions, 2026-12-10). Its ID is therefore a read link to the whole sheet, from any
  source. Whether that's intended is the owner's call. Not changed.
- Not verified: a restore from Backblaze has never been tested (it needs the owner's Backblaze
  login). Other branches' objects weren't checked one by one, and retention settings weren't read.

### Step 3: the Master Tracker's Licensors tab: NOT STARTED (owner)

Counted 2026-12-10 by exact name, from populated values: 32 distributors covering 2,657 titled
rows are not in the Licensors tab (110 rows). The largest are Meidas Touch Network 1,151, Audacy
445, Blue Wire 376, Jomboy Media 225, Huberman Lab 100, College Sports Co 80, Bleav 52 and Vox 50.
The design's 28 / 2,047 used a different basis (Studio import) and is older.

### Step 4: Q1–Q4 with Javi: NOT SENT, as far as can be seen

No reply on javirep/SwerveStudio PR #2 or issues #1 and #3. No matching Slack or Gmail thread
since 12-07 (keyword search only).

### Prototype: superseded by a second loop, needs an owner decision

Another session re-froze the eval at 10 scenarios (`180bd42`) and created a unique index
`prototype_pipeline_state_title_id_key` on the dev table. The result is 10/10 with a real upsert
(`5cd2670`, on fork). The owner's original rule was no constraints. The 7/7 result and the "upsert
impossible" finding below describe the first loop only.

## 2026-12-09: pipeline prototype (autoresearch loop): 7/7

- Branch `tconnet/pipeline-prototype` (worktree `../swervestudio-pipeline-prototype`), from
  `origin/main`, so the Deal ID workaround isn't in it. Pushed to `fork` only.
- Files are in `docs/ingest-tracker-merge/prototype/` on that branch: `eval.test.mjs` (frozen at
  `fbd323f`), `prototype.mjs`, `program.md`, `program-log.md`, `prototype_schema.sql`. Views are at
  `/pipeline-prototype` and `/api/pipeline-prototype`.
- One table, `prototype_pipeline_state`, in dev project `inltgbnnccsinqvyygnr` only, with RLS
  and explicit write grants. Drop it with `drop table public.prototype_pipeline_state`.
- First schema limit: upsert is impossible without a unique key on `title_id`. The loop
  worked around it with delete-then-insert, which is non-atomic.

## 2026-12-09

Owner reordering: backing up the production branch is now the top item, ahead of #15.

### Top item: production commits that exist only on the mini: PARTLY MITIGATED, decision pending

Measured on the mini with `git rev-list --not --remotes=origin` after a fetch:

- **148** commits on `codex/production-ingest-integration` are on no GitHub ref. The
  oldest is `d849d27`, 2026-12-02 15:44 PST. Counting every local branch, **156**.
- The M5 encrypted archive (2026-11-23) covers 23 commits ending at `4ac8043`. That
  commit is an ancestor of the GitHub ref `40c9e6b`, so those 23 are **already on
  GitHub**. The archive adds nothing for commits.
- The stash `stash@{0}` (`4c11ed0`) is on GitHub as `backup/stash-2026-11-16-renderer-edits`.

**What drove the 2026-11-23 "no push" decision.** The 11-23 record itself (issue #2
comment, and `reports/project-inventory-coordinator-handoff-2026-11-22.md` in
swerve-ops-records, hash matching the issue) gives no reason beyond "a push requires
separate authorization". The substantive reasons are in
`reports/review-plan-repo-exposure-2026-12-02.md`:

1. **Secrets.** A push publishes all reachable history. The review required a complete
   gitleaks-style scan of every commit being pushed and the stash before any push. The
   plan it reviewed claimed "the secrets scan is clean". The review said that scan's
   coverage wasn't established. No scan report exists in swerve-ops-records, and no
   scanner is installed on the mini or the MacBook.
2. **Branch protection.** The review also required protecting `main` and the production
   ref. GitHub refuses that for this repo: `GET .../branches/main/protection` returns
   403 "Upgrade to GitHub Pro or make this repository public". As written, this gate
   can't be met on the current plan.
3. **Not the reason, but relevant:** the 12-02 plan records that the production branch
   was pushed at 15:09 PST on 12-02 by an unidentified pusher (reflog "update by push").
   So GitHub already holds history up to `40c9e6b` that, per the review, was never scanned
   to its standard.

**Done today, within the approved #15 route:** `~/Dev/swerve-ingest-platform-mini` on the
MacBook is an SSH clone of the mini's production repo. Its only remote is the mini, with
the push URL disabled. All 156 mini-only commits are present (each checked with
`git cat-file -e`) and `git fsck --connectivity-only` is clean. The MacBook has FileVault
on. This is a second copy on a second machine, taken 2026-12-09. It is not an archive:
it doesn't update by itself and isn't backup media.

### Step 2: issue #15: FIX READY, not deployed

- The bug is still active. The live Titles tab now has **489** rows with a feed
  category in Type: 243 `Sports`, 202 `News/Politics`, 38 `Politics`,
  6 `Sports/Football`. It had 450 on 12-08. Read 2026-12-09 through the tracker's
  read-only Sheets credentials, using values rather than grid size (8,587 populated rows).
- **All 489 are episodic.** Every one has a Series Title and both S# and E#. That holds
  across MTN, the SST licensors (Jomboy, Blue Wire, Audacy, Bleav, Vox, College Sports
  Co, Fanatics) and the 2 Huberman Lab rows. No lane is non-episodic, so `Series` fits.
- Combat replays never pass through this writer. Its only caller is
  `ingest_service.py:1782`, and "replay" in that file means the outbox replay command.
  "Combat is Event" applies to rows added by hand, not to this fix.
- Other Type values outside the allowed list, not caused by #15: `Podcast` 1 row,
  blank 2 rows.
- Fix: commit `8373ec7` on `tconnet/issue-15-title-type` in the MacBook clone, on top
  of production `54d50a4`. Column C becomes the constant `Series`, and
  `build_title_values` refuses any value outside `TITLE_TYPES` (the same list as Studio's
  `titles_type_chk`). Outbox entries build their row at write time, so queued entries
  get the fix too.
- Tests on the MacBook: `test_tracker_titles*` ran 51, OK (baseline 49, OK). The six
  other modules that import the writer ran 268 with 1 failure,
  `test_real_transition_asset_plan_package_upload_and_hub_append`. The same test fails
  on the unmodified baseline: it needs `~/Dev/tools/swerve-cc-inject`, which this
  MacBook doesn't have. The full suite has not been run, and nothing has been run on the mini.
- **Not deployed.** It needs the owner's final yes on `Series`, plus approval to apply
  the patch to the production checkout and restart the ingest service.
  Correcting the 489 rows is a separate Master Tracker edit and needs per-change approval.

### Javi's 6 commits (origin/main `7f5b38f`..`75e39f6`, 2026-12-08 13:18–13:46 PST): no conflict

- `7f5b38f` "Ingest: hide the tracker tabs and Ingest button on the Ingest pages"
  doesn't touch the ingest tracker. Studio's "Ingest" pages (`/titles-tracker/ingest`,
  added 12-04) are Javi's manual title-creation form (`TitleForm`, Wasabi file
  check). The commit hides the Titles Tracker tabs on that form. It also adds
  `connection()` to two VOD routes.
  **Naming risk:** "Ingest" already means "create a title by hand" in Studio's UI and
  routes. The tracker's UI in Studio needs a different name and route. The design
  doesn't name one yet.
- `12bb4ad` adds `title_platforms` (migration `20261208170000_title_platform_status`).
  The design was written after it and already covers it (§0, §1 Q6). Checked against
  the migration: `updated_source` is limited to `app|api|vod|import`, and a `frequency`
  platform is seeded with `not_in_frequency`/`in_frequency`. Both match the design and
  the comment in proposed `…100100_frequency_videos.sql`. The proposed migrations'
  timestamps (20261209…) sort after it.
- `dde7cbb` "Schedule: Recent episodes" reads Studio `titles` by series and by the
  channel's `primaryLicensor` name. It's a consumer of the data the merge fixes, not a
  competitor. For Meidas it matches no licensor ("Meidas Touch Network" isn't in
  Studio, design §4), and the pipeline's SST/MTN episodes are the rows Studio rejects for
  Type. Steps 2 and 3 make his new feature work for those channels.
- `444408c`, `f1eb1bf`, `75e39f6`: VOD and Schedule UI only, no schema.
- PR #2 against new `origin/main`: MERGEABLE; state UNSTABLE (Vercel deploy not authorized).

### Records corrected

- swerve-home `wiki/services.md` (`6882836`, pushed): `local.ingest-tracker` runs from
  `~/services/swerve-ingest-platform`. The other two legacy jobs run from the production
  checkout. Read from the live plists.
- Stale in the design README, not yet edited: §0 says PR #14 is "open, not deployed"
  and the tracker is at `689306a`. It is deployed at `e5f13c8`.

## 2026-12-08

### Step 1: PR tconnet/swerve-ingest-platform#14 (tracker single-writer lock): DONE, verified

- Merged 2026-12-08 23:36:27Z, merge commit `e5f13c8`.
- Deployed. On the mini, `~/services/swerve-ingest-platform` is on `main` at
  `e5f13c8`. The `local.ingest-tracker` process (PID 94349) started at 15:36:42 PST,
  16 s after the merge. `GET /api/health` returns `revision: e5f13c8`.
- `apps/ingest-tracker/scripts/check-single-writer.js`, run on the mini against the
  deployed code, passed. It reported: 2 stdio MCP processes plus the API retained
  300 of 300 mutations, the direct writer was refused, a second server was refused,
  dead-PID takeover worked, and an unreachable server left the data unchanged. It runs
  in a scratch data directory on port 4399 with syncs off, so it does not exercise the
  live `db.json`.
- After the restart the first feed sync (15:36:42) and Master Tracker sync (15:37:03)
  both logged success. `server.err.log` holds an HTTP 429 and a "Duplicate GUID at
  rows 5479 and 5480" error. The file was last written at 01:04, before the deploy.
- Correction to the wiki: `services.md` says `local.ingest-tracker` runs from the
  production `~/Dev/swerve-ingest-platform` checkout. The live plist's
  WorkingDirectory is `~/services/swerve-ingest-platform/apps/ingest-tracker`.

### Step 2: issue tconnet/swerve-ingest-platform#15 (Type column): BLOCKED on two owner decisions

Code confirmed: on the mini, `tracker_titles.py:207` in `build_title_values` reads
`"C": _text(episode.get("category"))`.

Blockers (both resolved 2026-12-09, see above):

1. **The code isn't on GitHub.** `tracker_titles.py` exists only on the mini's
   production branch `codex/production-ingest-integration`. At 16:29 PST that branch
   was **171 commits ahead** of `origin/codex/production-ingest-integration` (`40c9e6b`,
   pushed 2026-12-02). An earlier count of 166 was taken at 15:3x and the branch has
   kept moving. The owner chose to build the fix from an SSH clone, without pushing.
2. **Which Type to write.** Nothing in the production code writes `Series`, `Event`,
   `Live Event` or `Movie` (`git grep` over non-test `*.py`). The 1,032 pipeline rows
   that the issue reports as correct therefore came from some other writer or were set
   by hand. **Decision needed:** the Type for SST, MTN and HUB, and whether any lane
   writes `Event`.

Correcting the 450 rows is a Master Tracker edit and needs the owner's explicit
go-ahead (hard rule 4). Not started.

### Steps 3–5

Not started. Step 3 (28 missing licensors) is the owner's sheet work. Step 4 (Q1–Q4)
is waiting on Javi. Step 5 waits on both.

### Javi's repo: no change

- PR javirep/SwerveStudio#2: open, no reviews. The only comment is the Vercel bot
  asking a team member to authorize the deploy.
- Issues #1 and #3: open, no comments.
