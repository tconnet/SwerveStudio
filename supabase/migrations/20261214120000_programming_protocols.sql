-- Programming protocols: the rules Claude follows when it builds a channel's Frequency schedule each night.
-- Edited on Schedule → Edit Programming Protocol; downloaded with GET /api/schedule/protocols/:channel.
--   programming_protocols          one per channel: policy settings, hard rules, upkeep steps
--   protocol_series                the series a protocol schedules: weekly targets, shelf life, curve, placeholders
--   protocol_fixed_blocks          recurring blocks that air at a set time (days + start), owned by one protocol
--   protocol_fixed_block_programs  the programs inside a block, in play order (same protocol as the block)
-- Everything outside the fixed blocks is flexible time, filled from the series targets.

-- ── Protocols ─────────────────────────────────────────────────────────────
create table if not exists public.programming_protocols (
  id                     uuid primary key default gen_random_uuid(),
  channel_id             uuid not null unique references public.channels (id) on delete cascade,
  active                 boolean not null default false,          -- the scheduled tasks fill flexible time from the series targets
  fallback               text,                                    -- what fills a slot when no series is owed airings
  spacing                text,                                    -- repeat-spacing rule, in words
  prime_note             text,                                    -- e.g. "Prime 8–11 PM ET is Don Lemon shows only."
  default_tolerance_min  int  not null default 0 check (default_tolerance_min between 0 and 60),
  max_change_pct         int  not null default 25 check (max_change_pct between 0 and 100),  -- weekly target guardrail
  recompute_hours        int  not null default 48 check (recompute_hours between 1 and 336),
  ext_shelf_weekdays     text[] not null default '{sat,sun,mon}'
                         check (ext_shelf_weekdays <@ array['mon','tue','wed','thu','fri','sat','sun']),
  -- Dayparts as minutes ET [from, to); "to" < "from" wraps past midnight.
  dayparts               jsonb not null default '{"overnight":[1380,360],"morning":[360,720],"afternoon":[720,1020],"evening":[1020,1200],"prime":[1200,1380]}',
  how_it_works           text[] not null default '{}',
  hard_rules             text[] not null default '{}',
  upkeep_steps           text[] not null default '{}',            -- "When a new episode arrives"
  links                  jsonb not null default '[]',             -- [{label, url}] shown in the header
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  updated_by             text
);
alter table public.programming_protocols enable row level security;

drop trigger if exists programming_protocols_set_updated_at on public.programming_protocols;
create trigger programming_protocols_set_updated_at
  before update on public.programming_protocols
  for each row execute function public.set_updated_at();

-- ── Series in a protocol ──────────────────────────────────────────────────
create table if not exists public.protocol_series (
  id                      uuid primary key default gen_random_uuid(),
  protocol_id             uuid not null references public.programming_protocols (id) on delete cascade,
  key                     text not null check (key ~ '^[a-z0-9-]+$'),  -- stable id for the API, e.g. hot-topics
  name                    text not null,
  position                int  not null default 0,
  series_id               uuid references public.series (id) on delete set null,  -- Titles Tracker series, when linked
  target                  int  not null default 0 check (target >= 0),            -- airings per Mon–Sun week, fixed included
  shelf_days              int  check (shelf_days between 1 and 60),               -- null = no limit (library)
  ext_shelf_days          int  check (ext_shelf_days between 1 and 60),           -- on the protocol's ext_shelf_weekdays
  curve                   int[] not null default '{}',                            -- % by day of age, day 1 = release day
  dayparts                text[] not null default '{overnight,morning,afternoon,evening,prime}',
  avg_length_min          numeric check (avg_length_min > 0),
  episodes_per_week       numeric not null default 0 check (episodes_per_week >= 0),
  note                    text,
  boost_amount            int,                                                    -- extra airings (negative cuts)
  boost_until             date,                                                   -- ET date, inclusive
  boost_note              text,
  live_program_id         text,                                                   -- Frequency program for Live Event blocks
  live_length_min         int  check (live_length_min > 0),
  placeholder_program_id  text,                                                   -- Frequency Premiere Placeholder program
  placeholder_length_min  int  check (placeholder_length_min > 0),
  placeholder_video_id    text,
  publishes               text,                                                   -- when new episodes usually come out
  now_inside              text,                                                   -- episode currently in the placeholder
  now_inside_updated_at   timestamptz,
  -- Weekly review (written by Claude)
  review_week             text,
  last_week_actual        int,
  last_week_target        int,
  rel_perf                numeric,                                                -- 0.12 = +12% vs expected
  suggested_target        int check (suggested_target >= 0),
  suggestion_why          text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  updated_by              text,
  unique (protocol_id, key),
  unique (protocol_id, id),                                                       -- target of the block programs' key
  constraint protocol_series_ext_shelf check (ext_shelf_days is null or (shelf_days is not null and ext_shelf_days > shelf_days)),
  constraint protocol_series_boost check ((boost_amount is null) = (boost_until is null)),
  constraint protocol_series_dayparts check (dayparts <@ array['overnight','morning','afternoon','evening','prime'])
);
create index if not exists protocol_series_protocol_idx on public.protocol_series (protocol_id, position);
alter table public.protocol_series enable row level security;

drop trigger if exists protocol_series_set_updated_at on public.protocol_series;
create trigger protocol_series_set_updated_at
  before update on public.protocol_series
  for each row execute function public.set_updated_at();

-- ── Fixed blocks ──────────────────────────────────────────────────────────
-- One row per block, with the weekdays it runs on (1 = Monday … 7 = Sunday). A block belongs to one protocol.
create table if not exists public.protocol_fixed_blocks (
  id                   uuid primary key default gen_random_uuid(),
  protocol_id          uuid not null references public.programming_protocols (id) on delete cascade,
  name                 text not null,
  start_min            int  not null check (start_min between 0 and 1439),     -- minutes after midnight ET
  start_tolerance_min  int  not null default 0 check (start_tolerance_min between 0 and 60),
  days                 smallint[] not null check (cardinality(days) between 1 and 7 and days <@ array[1,2,3,4,5,6,7]::smallint[]),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  updated_by           text,
  unique (protocol_id, id)
);
create index if not exists protocol_fixed_blocks_protocol_idx on public.protocol_fixed_blocks (protocol_id, start_min);
alter table public.protocol_fixed_blocks enable row level security;

drop trigger if exists protocol_fixed_blocks_set_updated_at on public.protocol_fixed_blocks;
create trigger protocol_fixed_blocks_set_updated_at
  before update on public.protocol_fixed_blocks
  for each row execute function public.set_updated_at();

-- ── Programs inside a block ──────────────────────────────────────────────
-- protocol_id ties the block and the series to the same protocol.
--   live         the series' live program
--   placeholder  the series' Premiere Placeholder program (plays whatever episode is inside it)
--   episode      the newest episode's own program (length varies)
create table if not exists public.protocol_fixed_block_programs (
  id           uuid primary key default gen_random_uuid(),
  protocol_id  uuid not null,
  block_id     uuid not null,
  position     int  not null,
  type         text not null check (type in ('live', 'placeholder', 'episode')),
  series_id    uuid not null,
  unique (block_id, position),
  foreign key (protocol_id, block_id) references public.protocol_fixed_blocks (protocol_id, id) on delete cascade,
  foreign key (protocol_id, series_id) references public.protocol_series (protocol_id, id) on delete restrict
);
create index if not exists protocol_fixed_block_programs_series_idx on public.protocol_fixed_block_programs (series_id);
alter table public.protocol_fixed_block_programs enable row level security;

-- ── Saving a block with its programs in one go ───────────────────────────
-- p_block_id null creates the block. p_programs: [{"type": "placeholder", "series_id": "<uuid>"}, ...] in play order.
create or replace function public.save_protocol_block(
  p_protocol_id uuid, p_block_id uuid, p_name text, p_start_min int, p_tolerance_min int,
  p_days smallint[], p_programs jsonb, p_by text
) returns uuid
language plpgsql
set search_path = public
as $$
declare
  v_id uuid := p_block_id;
begin
  if jsonb_typeof(p_programs) <> 'array' or jsonb_array_length(p_programs) = 0 then
    raise exception 'A block needs at least one program.' using errcode = '23514';
  end if;
  if v_id is null then
    insert into protocol_fixed_blocks (protocol_id, name, start_min, start_tolerance_min, days, updated_by)
    values (p_protocol_id, p_name, p_start_min, p_tolerance_min, p_days, p_by)
    returning id into v_id;
  else
    update protocol_fixed_blocks
       set name = p_name, start_min = p_start_min, start_tolerance_min = p_tolerance_min, days = p_days, updated_by = p_by
     where id = v_id and protocol_id = p_protocol_id;
    if not found then
      raise exception 'No fixed block with this id in this protocol.' using errcode = 'P0002';
    end if;
    delete from protocol_fixed_block_programs where block_id = v_id;
  end if;
  insert into protocol_fixed_block_programs (protocol_id, block_id, position, type, series_id)
  select p_protocol_id, v_id, (e.ord - 1)::int, e.item->>'type', (e.item->>'series_id')::uuid
  from jsonb_array_elements(p_programs) with ordinality as e(item, ord);
  return v_id;
end;
$$;
revoke all on function public.save_protocol_block(uuid, uuid, text, int, int, smallint[], jsonb, text) from public, anon, authenticated;
grant execute on function public.save_protocol_block(uuid, uuid, text, int, int, smallint[], jsonb, text) to service_role;

grant select, insert, update, delete on
  public.programming_protocols, public.protocol_series, public.protocol_fixed_blocks, public.protocol_fixed_block_programs
  to service_role;
