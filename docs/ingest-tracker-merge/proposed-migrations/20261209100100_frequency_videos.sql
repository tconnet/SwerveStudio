-- PROPOSAL, NOT APPLIED. Design and reasoning: docs/ingest-tracker-merge/README.md.
--
-- Ingest tracker, part 2: what Frequency Studio reports for each video (the tracker's Studio sync).
--
-- One row per Studio video, keyed by Studio's video_source_id, which is the feed GUID. That keeps it
-- independent of public.titles: suffixed GUIDs (javirep/SwerveStudio#3) and items with no title row
-- still get recorded. There is no foreign key to ingest_items either, so a video that reached Studio
-- some other way (a manual Studio ingest) can be recorded too.
--
-- Relationship to title_platforms (platform 'frequency'): that row is the human-facing summary
-- ("In Frequency", with the video ID in platform_ref) and needs a title row. This table is the raw
-- observation behind it. Whether the sync should maintain title_platforms too is open question 6 in
-- the README, because title_platforms.updated_source has no value for a sync today.

create table if not exists public.frequency_videos (
  feed_guid        text primary key check (feed_guid = lower(btrim(feed_guid)) and feed_guid <> ''),
  video_id         text unique check (video_id ~ '^[0-9]{6,}$'),  -- Studio's video ID (…/videos/<id>/…)
  status           text,            -- as Studio reports it. ENABLED and DISABLED are known; the full
                                    -- set is not, so no CHECK. Rules must use video_id, not status.
  programs         int check (programs >= 0),    -- Studio no_of_programs
  ad_breaks        int check (ad_breaks >= 0),   -- Studio ad_breaks_count
  available_at     timestamptz,
  thumb_url        text,            -- Studio CDN image URLs; never a signed URL
  image_url        text,
  first_found_at   timestamptz not null default now(),
  checked_at       timestamptz not null default now(),
  -- Set when an exact-GUID recheck finds nothing; cleared when it is found again. The live tracker never
  -- rechecks Done items, so a video that disappears from Studio goes unnoticed (finding (a), 2026-12-07).
  missing_since    timestamptz
);

create index if not exists frequency_videos_checked_idx on public.frequency_videos (checked_at);
create index if not exists frequency_videos_missing_idx on public.frequency_videos (missing_since) where missing_since is not null;

alter table public.frequency_videos enable row level security;
