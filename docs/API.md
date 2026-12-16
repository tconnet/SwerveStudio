# Swerve Studio API

Create, update and delete licensors, series and titles, generate VOD avails / MDU files, and read or edit the channels' programming protocols. All endpoints take and return JSON. The app's Ingest page (`/titles-tracker/ingest`, tabs Title / Series / Licensor) uses the same rules.

## Authentication

Either:

- **API key** (scripts, integrations): `Authorization: Bearer <STUDIO_API_KEY>`. The key is the `STUDIO_API_KEY` environment variable (in `.env` locally, and in Vercel → Settings → Environment Variables for the live site). Anyone with the key can create records, so keep it out of chats, code and commits.
- **Signed-in session** with the **editor** or **admin** role (for the app itself). The read-only VOD endpoints only need a signed-in user (any role).

Requests must send `Content-Type: application/json`.

## Endpoints

| Method | Path | Creates |
|---|---|---|
| POST | `/api/licensors` | a licensor |
| POST | `/api/series` | a series (+ its genres) |
| POST | `/api/titles` | a title (+ its genres) |
| PATCH | `/api/licensors/:id`, `/api/series/:id`, `/api/titles/:id` | updates the fields sent |
| DELETE | `/api/licensors/:id`, `/api/series/:id`, `/api/titles/:id` | soft delete |

A successful create returns **201** with `{ "data": { ...the saved row } }`; updates and deletes return **200**.

### POST /api/licensors

| Field | Rules |
|---|---|
| `name` | required, unique |
| `code` | optional, 2–10 letters/digits, unique, saved upper-case |

Licensors also take `primary_channel_id` (a channel id) or `primary_channel` (the channel's name or Frequency channel
id, e.g. `"1741"`): the Frequency channel, and so the MRSS feed, its titles go to. Empty clears it.

### POST /api/series

| Field | Rules |
|---|---|
| `name` | required |
| `id` | optional Series GUID (generated when missing) |
| `licensor_id` / `licensor` | the licensor's id, or its name or code (e.g. `"MEID"`) |
| `genres` | Roku genre names, in order (array or comma-separated) |
| `synopsis` / `short_synopsis` | max 250 / 110 characters |
| `rating` | G, PG, PG13, TV-G, TV-PG, TV-14 |
| `release_date` | YYYY-MM-DD |
| `country` | ISO 2-letter code |
| `sling_id` | 12 digits, unique; generated when missing |
| `tms_id`, `main_cast`, `tags`, `default_art_filename`, `background_art_filename`, `vertical_art_filename`, `box_art_filename`, `hero_art_filename` | optional |

### POST /api/titles

Send one title (a JSON object) or several (a list of up to 50 objects). A list is saved one title after the other;
the response is `{ "data": [{ "index", "status", "data" | "error", "details" }], "created", "failed" }`, with HTTP
201 when all were created and 207 when some were refused (the others are still saved).

| Field | Rules |
|---|---|
| `title` | required |
| `id` | optional Title GUID (generated when missing) |
| `type` | Movie, Series, Event, Live Event |
| `series_id` / `series` | an existing series, by id or by name (exact, ignoring case) |
| `season_number`, `episode_number` | whole numbers |
| `licensor_id` / `licensor` | id, name or code; defaults to the series' licensor |
| `genres` | Roku genre names |
| `synopsis` / `short_synopsis` | max 250 / 110 characters |
| `rating` | as for series |
| `duration_minutes` | number; when missing, read from the video in Wasabi (its MP4 header) |
| `release_date` | YYYY-MM-DD |
| `country_of_origin` | ISO 2-letter code |
| `ad_break_frames` | timecodes `HH:MM:SS;FF` (array or comma-separated) |
| `sling_id` | 12 digits, unique; generated when missing |
| `asset_filename`, `file_path` | generated when missing, with the Master Tracker formulas (from licensor, series, season and episode) |
| `deal_id` | id of a deal in the deals table |
| `sling_category` | MMA, Bare Knuckle, Boxing, Movies / Documentries, Pub Sports, Other Sports, Podcasts |
| `tags`, `main_cast`, `original_video_filename`, `original_captions_filename`, `original_art_filename`, `textless_art_filename`, `vertical_art_filename`, `tms_id`, `analytics_category` | optional |
| `send_to_frequency` | true: also add it to its licensor's primary channel MRSS feed (see [Frequency MRSS feeds](#frequency-mrss-feeds)). Checked before saving: refused when the licensor has no primary channel or its feed isn't run by Swerve Studio. The response then has `frequency` with the publish result. |

### Files in Wasabi

Before a title is saved, its files are checked in Wasabi (bucket `swerve-titles`):

- **Video, captions and thumbnail** must end up at `<file_path><asset_filename>.mp4`, `.srt` and `.jpg`.
  - When they're already there, nothing changes.
  - When they're elsewhere in the licensor's folder (the first part of `file_path`), under the asset filename or under `original_video_filename` / `original_captions_filename` / `original_art_filename`, they're **moved** there.
  - An original filename without an extension gets the expected one. A `.png` or `.jpeg` thumbnail is converted to `.jpg`.
- **Textless and vertical art** (`textless_art_filename`, `vertical_art_filename`) must exist somewhere in the licensor's folder and are never moved.
  - When not sent, they default to the series' `background_art_filename` and `vertical_art_filename`.
  - When Wasabi has the file with different capitalization, the real filename is saved.

Names are matched regardless of capitalization. A file found in several places outside the title's folder is an error, since it's unclear which to use.

If any file is missing, the title isn't saved and nothing is moved: **400** with `details` naming each missing file (under `original_video_filename`, `original_captions_filename`, `original_art_filename`, `textless_art_filename`, `vertical_art_filename`). The response of a successful create includes `files_moved`: `[{ "from": "...", "to": "..." }]`.

Only the licensor's folder is searched, not the whole bucket, because listing the whole bucket takes minutes.

## Updating (PATCH)

Send only the fields to change, with the same rules as when creating. An empty value (`""` or `null`) clears a field; `genres` replaces the whole list. Deleted records can't be updated (404).

Fields used in file names can't change, because the files in Wasabi would need renaming. Sending one is a **400**, unless its value is unchanged:

- **Titles:** `series_id`, `season_number`, `episode_number`, `licensor_id`/`licensor`, `asset_filename` and `file_path`. `title` is also locked unless the title is an episode, since episodes are named SxxEyy. A renamed title keeps its old name under Previous names.
- **Series:** `name` and `licensor_id`/`licensor`, once the series has any title (active, deleted or archived).
- **Licensors:** `name` and `code`, once the licensor has any title.
- **Always:** `id` and `sling_id`.

## Deleting (DELETE)

This is a soft delete: the record gets `deleted_at` and `deleted_by` and disappears from the app and the API, but stays in the database. To restore it, clear `deleted_at` in Supabase. Deleted names, codes and Sling IDs stay taken.

A series can't be deleted while it has titles, and a licensor can't be deleted while it has series or titles (**409**). Delete those first.

## Platform status

Where each title is on each VOD platform (Roku, Sling, Fubo, Pluto, Tubi, Xumo, Amazon, Vizio, FSN, RSC, Future Today, Frequency). Each platform has its own statuses, in workflow order. A title with no status on a platform is "not tracked" there. Every change is kept in a history, with who made it and from where (`app`, `api`, `vod`, `import`).

| Method | Path | Does |
|---|---|---|
| GET | `/api/platforms` | the platforms and their statuses (`code`, `label`), in order |
| GET | `/api/titles/:id/platforms` | a title's status on every platform, plus its history |
| PATCH | `/api/platform-status` | sets one platform's status for many titles (editor role, or the API key) |

### PATCH /api/platform-status

| Field | Rules |
|---|---|
| `platform` | required: slug or name, e.g. `roku` |
| `status` | required: status code or label (e.g. `avails_sent` or `"Avails Sent"`), or `null` to stop tracking |
| `title_ids` | required: Title GUIDs (up to 5,000) |
| `platform_ref` | optional: the platform's own id for the title |
| `platform_url` | optional: an https:// link to the title on the platform (Frequency: its program page) |
| `live_on`, `removed_on` | optional: YYYY-MM-DD |
| `notes` | optional, up to 1,000 characters |

Optional fields are only changed when sent; an empty value clears them. Returns `{ "data": { "platform", "status", "updated" } }`.

```bash
curl -X PATCH https://swervestudio.vercel.app/api/platform-status \
  -H "Authorization: Bearer $STUDIO_API_KEY" -H "Content-Type: application/json" \
  -d '{"platform":"roku","status":"avails_sent","title_ids":["<title GUID>"]}'
```

`GET /api/vod/titles` also filters by platform status: `?platform=roku&status=avails_sent`, or `status=untracked` for titles with no status there.

**Imported from the Master Tracker.** Statuses were first imported from the Titles tab's platform columns by a one-time local script (the sheet is only read).
- Values are matched to statuses by label. Unknown values are added as new statuses.
- Re-running it updates only statuses that came from earlier imports; changes made in the app or API are kept.
- A status removed in the app comes back if the sheet still has a value for it.

## VOD avails and MDUs

Generate a platform's avails or MDU (metadata update) file for a set of titles. These are the same files as the VOD page (`/vod`), with the templates from next_vod_master_sync. Nothing is written anywhere.

| Method | Path | Does |
|---|---|---|
| GET | `/api/vod/templates` | lists the templates: `id`, `platform`, `kind` (avails / mdu), `label`, `format` (xlsx / csv / xml) |
| GET | `/api/vod/titles` | finds titles: `licensor`, `series` (name contains), `series_id`, `title`, `type`, `ids` (comma-separated GUIDs), `limit` (default 500, max 2000), `offset` (for the next pages). Returns `{ data: [...], total, offset, truncated }`, each with rights dates and territories from its deal. |
| POST | `/api/vod/generate` | generates a file |

Templates: `roku-avails`, `pluto-avails`, `tubi-avails`, `roku-mdu-movies`, `roku-mdu-episodes`, `tubi-mdu-movies`, `tubi-mdu-series`, `tubi-mdu-episodes`, `pluto-mdu-series`, `future-today-mdu-movies`, `future-today-mdu-series`, `frequency-manifest`, `amazon-pv-mrss`, `xumo-rss-episodes`, `xumo-rss-movies`.

### POST /api/vod/generate

| Field | Rules |
|---|---|
| `template` | required, a template id |
| `title_ids` | Title GUIDs, in the order the rows should appear (up to 5,000) |
| `series_id` / `licensor` | instead of `title_ids`: every active title of the series, or of the licensor (name contains), up to 2,000 |

Returns **200** with:

```json
{ "data": { "file_name": "Swerve-Roku-Avails-2026-12-08-16-13-43.xlsx", "content_type": "...", "titles": 12,
            "file_base64": "...", "problems": [{ "title": "...", "field": "End Date", "message": "..." }] } }
```

With `?download=1`, the response is the file itself (`Content-Disposition: attachment`), and the `X-Vod-Problems` header gives the number of problems.

`problems` lists what the platform would likely reject, such as missing required fields, bad formats, rights already ended, or (for XML feeds) files not found in Wasabi. The file is still generated; check the problems before sending it.

Where the data comes from:
- **Rights start/end and territories:** the title's deal. A title with no deal has no rights dates.
- **Genres:** the title's genres in order. Frequency and Amazon use the first genre, mapped to their own genre list.
- **Roku files:** use Roku's own template: its sheet name, headers, column order and instructions row, so data starts on row 3.
- **XML feeds (Amazon PV, Xumo):** carry signed Wasabi download links for video, captions and art. They are valid for 7 days, so regenerate the feed if a platform pulls it later.

```bash
curl -X POST https://swervestudio.vercel.app/api/vod/generate \
  -H "Authorization: Bearer $STUDIO_API_KEY" -H "Content-Type: application/json" \
  -d '{"template":"roku-avails","series_id":"<series GUID>"}'
```

## Frequency MRSS feeds

Each licensor has a **primary channel** (`licensors.primary_channel_id` → `channels`). A channel whose feed is run by
Swerve Studio (`channels.feed_enabled`; today The Don Lemon Channel, `don-lemon-channel.xml`, and The Bulwark, `the-bulwark.xml`) has an MRSS file in
S3 `swervetitles/metaFiles/Frequency/`, served at `https://d16xme4va98i57.cloudfront.net/metaFiles/Frequency/<file>`.
It lists every title sent to the channel; Frequency polls it and ingests new items (`guid` = Title GUID).
Frequency statuses, in order: **Not in Frequency** → **In MRSS feed** (set when a title is sent to its channel's feed) →
**Program created** (set by the ingest when the Frequency program exists: `PATCH /api/platform-status` with
`{"platform": "frequency", "status": "program_created", "platform_ref": "<program id>", "platform_url": "https://studio.frequency.com/manage/6835718968521935611/videos/<video id>/linear/<program id>", "title_ids": ["<Title GUID>"]}`) →
**Program validated** (set by an operator on **Titles Tracker → QC programs**, where new ad breaks can be entered and are saved to the title, or with Validate program on the title page).
Sending a title again never moves it back from Program created / validated. A feed is only written when titles are
sent to it (or published by hand with `POST /api/frequency/feeds/:channel`); there is no scheduled republish. Media links
are signed Wasabi links valid 7 days, enough for Frequency, which polls the feed every 15 minutes.
Meidas Touch Network and Swerve Sports Talk feeds are still written by Trey's job, so they're not enabled here.

| Method | Path | Does |
|---|---|---|
| POST | `/api/titles` with `"send_to_frequency": true` | creates the title and sends it |
| POST | `/api/titles/:id/frequency` | sends an existing title (again: just republishes) |
| GET | `/api/frequency/feeds` | channels, their feed file / URL, titles sent (viewer) |
| GET | `/api/frequency/feeds/:channel` | the feed XML as it would be published now; nothing is uploaded (viewer) |
| POST | `/api/frequency/feeds/:channel` | builds and uploads the feed |

`:channel` is the channel's `id` from `GET /api/frequency/feeds`.

The publish result: `{ channel (the channel id), name, feed_url, items, problems: [{ title_id, title, error }], published, error? }`.
Titles missing their video or thumbnail in Wasabi, a rating, or a synopsis are left out of the feed and listed in `problems`.

## Programming protocols

The rules Claude follows when it builds a channel's Frequency schedule: fixed blocks, series targets and hard rules.
Edited on **Schedule → Edit Programming Protocol** (`/schedule/<channel>/protocol`). `:channel` is the Schedule name
(`don-lemon`, `bulwark`, …) or the Frequency channel id (`1741`). Reading needs any signed-in user or the API key;
changes need the editor role or the API key.

| Method | Path | Does |
|---|---|---|
| GET | `/api/schedule/protocols` | lists the channels that have a protocol |
| GET | `/api/schedule/protocols/:channel` | **the whole protocol**: download it before every schedule run |
| POST | `/api/schedule/protocols/:channel` | starts an empty protocol for a channel that has none |
| PATCH | `/api/schedule/protocols/:channel` | settings: `active`, `fallback`, `spacing`, `operator_email` (emailed when the schedule falls back to the library), `default_tolerance_min`, `max_change_pct`, `recompute_hours`, `default_shelf_days` (3), `default_ext_shelf_days` (used for series that leave theirs blank; empty = none), `hard_rules`, `upkeep_steps`, `how_it_works` (lists: arrays, or one item per line), `links` ([{label, url}]) |
| POST | `/api/schedule/protocols/:channel/series` | adds a series (`key`, `name` required) |
| PATCH | `/api/schedule/protocols/:channel/series/:series` | changes a series (`:series` = its key, e.g. `hot-topics`) |
| DELETE | `/api/schedule/protocols/:channel/series/:series` | removes a series; refused while a fixed block uses it |
| POST | `/api/schedule/protocols/:channel/blocks` | adds a fixed block |
| PATCH / DELETE | `/api/schedule/protocols/:channel/blocks/:id` | changes / removes a fixed block |

**The download** (`GET /api/schedule/protocols/:channel`) returns `{ data }` with:

- `settings`, `hard_rules`, `how_it_works`, `upkeep_steps`, and `updated_at` (when anything in the protocol last changed);
- `series`: each series by `key` with `target`, active `boost`, `effective_target`, `fixed_airings`, `flexible_airings`,
  `shelf_days`, `ext_shelf_days` (as set; blank = the protocol default), `effective_shelf_days` / `effective_ext_shelf_days` (what to schedule by: the extended shelf life is used when content within the shelf life is thin, usually weekends and Mondays, before the fallback), `curve` (% by day of age, day 1 = release day),
  `dayparts`, `live_program` and `placeholder` (`program_id`, `length_min`, `now_inside`), and the weekly `review`;
- `fixed_blocks`: `name`, `days` (`mon` … `sun`), `start` / `end` (HH:MM ET; `crosses_midnight`), `start_tolerance_min`,
  `length_min` (`length_exact` false when it includes Regular Episodes or a program with no length on file) and
  `programs` in play order: `type` (`live`, `placeholder`, `episode`), `series`, `program_id` (null for `episode`:
  air the newest episode), `planned_start`, `length_min`, and `problem` when the program can't be placed without guessing;
- `fixed_blocks_by_day`: each weekday's blocks in order; everything else is flexible time.

**Series fields** (PATCH sends only what changes; empty clears): `name`, `key`, `target`, `shelf_days` (blank = no
limit), `ext_shelf_days`, `curve` (one value per day up to the extended shelf life; changing `shelf_days` alone resizes
it), `dayparts`, `avg_length_min`, `episodes_per_week`, `note`, `boost_amount` + `boost_until` (YYYY-MM-DD) + `boost_note`,
`live_program_id`, `live_length_min`, `placeholder_program_id`, `placeholder_length_min`, `placeholder_video_id`,
`publishes`, `series_id` (Titles Tracker series). Written by the scheduled tasks:

- 30-minute task, after swapping an episode into a placeholder: `{ "now_inside": "S2E23 · Episode title" }` (the time is stamped);
- weekly review: `review_week`, `last_week_actual`, `last_week_target`, `rel_perf` (0.12 = +12%), `suggested_target`, `suggestion_why`.

**Fixed block fields**: `name` (blank: made from the programs), `start` (`"21:00"`, ET) or `start_min`,
`start_tolerance_min` (0–60, default the protocol's), `days` (`[1, 2, 3]` with 1 = Monday, or `["mon", "tue"]`),
`programs` (`[{ "type": "placeholder", "series": "hot-topics" }, ...]`, replaces the whole list). A block that would
overlap another one on any day is refused (409).

## AI skills

Instructions (SKILL.md files) that teach an AI how to do Swerve work, shown on **AI skills** (`/ai-skills`). Each is
`ai-skills/<slug>/SKILL.md` in this repo (front matter: `name`, `description`). Reading needs any signed-in user or the API key.

| Method | Path | Does |
|---|---|---|
| GET | `/api/ai-skills` | lists the skills: `slug`, `name`, `description`, `url` |
| GET | `/api/ai-skills/:slug` | the skill's SKILL.md as Markdown (`?download=1` saves it as a file) |

## Errors

`{ "error": "...", "details": ... }` with:

- **400**: invalid fields; `details` maps each field to what's wrong. Unknown fields are rejected too, to catch typos.
- **401**: no or wrong API key / not signed in.
- **403**: signed in without the editor role.
- **404**: no record with this id, or it was deleted.
- **409**: already exists (same id, name, code or Sling ID), or the record is still in use (delete).
- **415**: body isn't sent as JSON.

## Example

```bash
curl -X POST https://swervestudio.vercel.app/api/titles \
  -H "Authorization: Bearer $STUDIO_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"title":"Episode 12","type":"Series","series_id":"<series GUID>","season_number":1,"episode_number":12,"genres":["news"]}'
```
