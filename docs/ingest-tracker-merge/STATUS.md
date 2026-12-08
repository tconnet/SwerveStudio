# Ingest Tracker merge: status

Coordination notes for the work in [README.md](README.md). Newest first.
Each entry says what was run and what it returned. "Unverified" means not checked.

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

Blockers:

1. **The code isn't on GitHub.** `tracker_titles.py` exists only on the mini's
   production branch `codex/production-ingest-integration`. That branch is
   **166 commits ahead** of `origin/codex/production-ingest-integration`, which was
   last pushed 2026-12-02 (`40c9e6b`). Commit `07f9c73`, cited in the issue, is not on
   GitHub. A fix can't be developed without creating a worktree inside that
   production checkout, and the global rules forbid that.
   Separately, that's 166 commits with a single copy on one disk.
   **Decision needed:** may the branch be pushed to GitHub, for example as
   `backup/2026-12-08-production-07f9c73`, so the fix can branch from it on the MacBook?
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
