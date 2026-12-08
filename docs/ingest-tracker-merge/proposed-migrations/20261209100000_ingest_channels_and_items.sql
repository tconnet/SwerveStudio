-- PROPOSAL, NOT APPLIED. Design and reasoning: docs/ingest-tracker-merge/README.md.
-- Kept out of supabase/migrations on purpose, so `supabase db push` can't apply it.
--
-- Ingest tracker, part 1: channels (one per MRSS feed) and ingest items (one per feed item).
--
--   ingest_channels  the tracker's channels: swerve, meidas, huberman. These are MRSS lanes, not the
--                    linear channels in lib/schedule-time.ts; schedule_slug links the two where one exists.
--   ingest_items     one row per feed item, keyed by the feed GUID.
--
-- What an item does NOT store: title, series, season, episode, rating, duration, synopsis, tags.
-- public.titles owns those; the ingest_items_resolved view (part 5) joins them in. feed_title and
-- feed_series_title are only display fallbacks for items that have no title row (yet).
--
-- No foreign key to titles: the feed item exists before its title row does (the pipeline publishes,
-- then queues the Titles row), and on 2026-12-08 479 of 1,511 tracker items (32%) had no title row in
-- Studio at all. The view resolves the link by GUID instead.

-- ── Channels ──────────────────────────────────────────────────────────────
create table if not exists public.ingest_channels (
  id                    text primary key check (id ~ '^[a-z0-9-]+$'),
  name                  text not null unique,
  short                 text not null unique,
  color                 text check (color ~ '^#[0-9a-fA-F]{6}$'),
  feed_url              text,                         -- public MRSS URL the feed sync reads
  frequency_account_id  text,
  schedule_slug         text,                         -- key in lib/schedule-time.ts CHANNELS, if any
  last_sync_at          timestamptz,
  last_sync_count       int check (last_sync_count >= 0),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

drop trigger if exists ingest_channels_set_updated_at on public.ingest_channels;
create trigger ingest_channels_set_updated_at
  before update on public.ingest_channels
  for each row execute function public.set_updated_at();

alter table public.ingest_channels enable row level security;

-- Same values as the tracker's DEFAULT_CHANNELS (server/db.js).
insert into public.ingest_channels (id, name, short, color, feed_url, frequency_account_id, schedule_slug) values
  ('swerve',   'Swerve Sports Talk', 'SST', '#f97316',
   'https://d16xme4va98i57.cloudfront.net/metaFiles/Frequency/swerve-sports-talk.xml',   '6835718968521935611', 'swerve-sports-talk'),
  ('meidas',   'The Meidas Touch',   'MT',  '#3b82f6',
   'https://d16xme4va98i57.cloudfront.net/metaFiles/Frequency/meidastouch-network.xml',  '6835718968521935611', 'meidas-touch'),
  ('huberman', 'Huberman Lab',       'HL',  '#10b981',
   'https://d16xme4va98i57.cloudfront.net/metaFiles/Frequency/huberman-lab.xml',         '6835718968521935611', null)
on conflict (id) do nothing;

-- ── Items ─────────────────────────────────────────────────────────────────
create table if not exists public.ingest_items (
  id                      bigint generated always as identity primary key,
  legacy_id               text unique check (legacy_id ~ '^ING-[0-9]{4,}$'),  -- db.json id; old links and activity still resolve
  channel_id              text not null references public.ingest_channels (id) on delete restrict,
  -- Frequency's video_source_id. Usually equal to titles.id, but text, not uuid: a forced re-ingest
  -- appends a suffix (javirep/SwerveStudio#3), and Frequency then knows the item by the suffixed value.
  feed_guid               text not null unique check (feed_guid = lower(btrim(feed_guid)) and feed_guid <> ''),
  source                  text not null default 'feed' check (source in ('feed', 'manual')),
  youtube_video_id        text check (youtube_video_id ~ '^[A-Za-z0-9_-]{11}$'),

  -- What the feed said. Observed by the feed sync, never edited by people.
  feed_title              text not null,
  feed_series_title       text,
  feed_pub_date           timestamptz,
  feed_modified_at        timestamptz,
  feed_cue_points_ms      int[] not null default '{}',   -- frequency:cuepoints as published (ms)
  feed_duration_seconds   numeric check (feed_duration_seconds >= 0),
  feed_asset_name         text,
  media_expires_at        timestamptz,   -- from the signed media URL's X-Amz-Date + X-Amz-Expires; the URL is never stored
  first_seen_at           timestamptz not null default now(),
  last_seen_at            timestamptz not null default now(),

  -- Workflow: set by people, or by the reconcile rule (taskType follows ad breaks -> program -> title record).
  status                  text not null default 'New'
                          check (status in ('New', 'In Progress', 'Review', 'Blocked', 'Done')),
  priority                text not null default 'Medium'
                          check (priority in ('Urgent', 'High', 'Medium', 'Low')),
  task_type               text not null default 'Ad Breaks'
                          check (task_type in ('Ad Breaks', 'Video Edit', 'Metadata', 'QC', 'Program Setup', 'Update Master Tracker')),
  assignee_id             uuid references public.users (id) on delete set null,
  notes                   text,
  operator_notes          text,
  program_created         boolean not null default false,  -- sticky: a person, or Studio showing >= 1 program
  title_record_confirmed  boolean not null default false,  -- was updatedInMT
  title_record_opt_out    boolean not null default false,  -- a person unticked it; syncs stop re-ticking
  auto_completed_at       timestamptz,
  auto_reason             text,
  auto_complete_opt_out   boolean not null default false,  -- a person reopened an auto-completed item

  -- MRSS ingest watch (tracker PR #14): evaluated by public.ingest_evaluate_watch() in part 5.
  watch_state             text not null default 'ok' check (watch_state in ('ok', 'warn', 'alert', 'final')),
  watch_since             timestamptz,
  watch_evaluated_at      timestamptz,

  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  updated_by              text,   -- email, or a sync's name ("Feed sync", "Studio sync", "Ingest platform")
  check ((watch_state = 'ok') = (watch_since is null)),
  check (auto_completed_at is null or status = 'Done' or auto_complete_opt_out)
);

create index if not exists ingest_items_channel_idx  on public.ingest_items (channel_id, first_seen_at desc);
create index if not exists ingest_items_open_idx     on public.ingest_items (status, priority) where status <> 'Done';
create index if not exists ingest_items_watch_idx    on public.ingest_items (watch_state) where watch_state <> 'ok';
create index if not exists ingest_items_assignee_idx on public.ingest_items (assignee_id) where assignee_id is not null;

drop trigger if exists ingest_items_set_updated_at on public.ingest_items;
create trigger ingest_items_set_updated_at
  before update on public.ingest_items
  for each row execute function public.set_updated_at();

alter table public.ingest_items enable row level security;
