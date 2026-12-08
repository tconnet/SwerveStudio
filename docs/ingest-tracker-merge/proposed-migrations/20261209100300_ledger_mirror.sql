-- PROPOSAL, NOT APPLIED. Design and reasoning: docs/ingest-tracker-merge/README.md, section 3.
--
-- Ingest tracker, part 4: a READ-ONLY MIRROR of the ingest ledger. Work items, stage events and holds.
--
-- The ledger (SQLite, on the Mac mini) stays authoritative and local. The pipeline writes it inside
-- each stage, needs it when the network is down, and its schema is versioned by the ledger contract
-- (class 2 migrations raise the writer floor). None of that can depend on a remote database.
--
-- A replicator on the mini pushes ledger changes here, one way, when it can reach Postgres:
--   * stage events are append-only and pushed by the ledger's event_id cursor;
--   * work items are upserted by the ledger's updated_at_utc;
--   * ledger_replication records how far it got and when, so Studio can show how stale the mirror is.
-- Studio never writes these tables, and the pipeline never reads them.
--
-- Deliberately NO CHECK constraints copying the ledger's enums (stages, states, priorities). If the
-- ledger gains a stage, the mirror must take it, not stall replication; the ledger's own CHECKs are the
-- validation. Identity constraints (keys, uniqueness) are kept.
--
-- detail_json can carry paths and error text. The replicator must pass it through the same sanitizer the
-- pipeline uses for tracker failure reports (tracker_failures.sanitize: no signed URLs, tokens, keys)
-- before pushing; see README risk R6.

-- ── Work items ────────────────────────────────────────────────────────────
create table if not exists public.ledger_work_items (
  video_id             text primary key,          -- ledger key (YouTube video ID)
  source_key           text not null,
  source_name          text not null,
  priority             text not null,             -- P1 / P2 / P3 in today's ledger
  source_published_at  timestamptz not null,
  title                text not null,
  state                text not null,             -- queued / running / held / failed / complete in today's ledger
  hold_reason          text,                      -- set exactly when state = 'held' (a ledger CHECK)
  title_guid           text,                      -- from episode_identity_reservations, once reserved
  swerve_channel       text,                      -- SST / MTN, from the same reservation
  created_at           timestamptz not null,      -- ledger times, not mirror times
  updated_at           timestamptz not null,
  mirrored_at          timestamptz not null default now()
);
create index if not exists ledger_work_items_state_idx on public.ledger_work_items (state, updated_at desc);
create index if not exists ledger_work_items_title_guid_idx on public.ledger_work_items (lower(title_guid));
alter table public.ledger_work_items enable row level security;

-- ── Stage events (append-only) ────────────────────────────────────────────
create table if not exists public.ledger_stage_events (
  event_id      bigint primary key,               -- the ledger's event_id
  -- Deferred, so one replication transaction can carry a new work item and its first events in any order.
  video_id      text not null references public.ledger_work_items (video_id) deferrable initially deferred,
  stage         text not null,
  attempt       int  not null,
  state         text not null,                    -- running / succeeded / failed / held / skipped in today's ledger
  occurred_at   timestamptz not null,
  detail        jsonb not null default '{}',      -- sanitized detail_json
  mirrored_at   timestamptz not null default now(),
  unique (video_id, stage, attempt)
);
create index if not exists ledger_stage_events_video_idx on public.ledger_stage_events (video_id, occurred_at desc);
alter table public.ledger_stage_events enable row level security;

-- Append-only: refuse updates and deletes, so the mirror can't drift from the ledger's history.
create or replace function public.ledger_stage_events_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'ledger_stage_events is append-only (mirror of the ingest ledger)';
end $$;

drop trigger if exists ledger_stage_events_append_only on public.ledger_stage_events;
create trigger ledger_stage_events_append_only
  before update or delete on public.ledger_stage_events
  for each row execute function public.ledger_stage_events_append_only();

-- ── Replication state (single row) ────────────────────────────────────────
create table if not exists public.ledger_replication (
  id                          smallint primary key default 1 check (id = 1),
  last_event_id               bigint not null default 0,
  last_work_item_updated_at   timestamptz,
  last_pushed_at              timestamptz,      -- the replicator's last successful push; the staleness signal
  ledger_contract             text,             -- contract version the replicator read from contract_meta
  runtime_mode                text,             -- what the mini reports, e.g. 'normal' or 'scratch_fallback' (S-001)
  replicator_revision         text
);
insert into public.ledger_replication (id) values (1) on conflict (id) do nothing;
alter table public.ledger_replication enable row level security;

-- ── Holds ─────────────────────────────────────────────────────────────────
-- A hold is not its own record in the ledger: it is a work item in state 'held' with a hold_reason.
-- held_since is the latest 'held' stage event, when there is one.
create or replace view public.ledger_holds with (security_invoker = true) as
select
  w.video_id,
  w.title,
  w.title_guid,
  w.swerve_channel,
  w.hold_reason,
  coalesce(e.occurred_at, w.updated_at) as held_since,
  e.stage as held_at_stage,
  w.mirrored_at
from public.ledger_work_items w
left join lateral (
  select s.occurred_at, s.stage from public.ledger_stage_events s
  where s.video_id = w.video_id and s.state = 'held'
  order by s.occurred_at desc limit 1
) e on true
where w.state = 'held';
