-- PROPOSAL, NOT APPLIED. Design and reasoning: docs/ingest-tracker-merge/README.md.
--
-- Ingest tracker, part 5: settings, the MRSS ingest watch, the resolved item view, and who can write what.
--
--   ingest_settings           the tracker's config.json knobs that are data, not secrets
--   ingest_evaluate_watch()   the MRSS ingest watch rule (tracker PR #14), run by pg_cron every 15 minutes.
--                             It runs in the database, so it keeps watching while the Mac mini is down.
--   ingest_items_resolved     an item with its title, series and Frequency video joined in
--   ingest_mini               the role the Mac mini signs in as: writes the ledger mirror, reports failures

-- ── Settings (single row) ─────────────────────────────────────────────────
create table if not exists public.ingest_settings (
  id                          smallint primary key default 1 check (id = 1),
  backlog_days                int     not null default 14 check (backlog_days >= 0),
  done_requires_title_record  boolean not null default true,     -- was doneRequiresMasterTracker
  watch_warn_hours            numeric not null default 3  check (watch_warn_hours > 0),
  watch_alert_hours           numeric not null default 12,
  watch_expiry_hours          numeric not null default 48 check (watch_expiry_hours > 0),
  watch_backfill_grace_hours  numeric not null default 12 check (watch_backfill_grace_hours >= 0),
  updated_at                  timestamptz not null default now(),
  check (watch_alert_hours > watch_warn_hours)
);
insert into public.ingest_settings (id) values (1) on conflict (id) do nothing;

drop trigger if exists ingest_settings_set_updated_at on public.ingest_settings;
create trigger ingest_settings_set_updated_at
  before update on public.ingest_settings
  for each row execute function public.set_updated_at();

alter table public.ingest_settings enable row level security;

-- ── MRSS ingest watch ─────────────────────────────────────────────────────
-- Same rule as tracker PR #14 (server/db.js evaluateIngestWatch):
--   a feed item with no Studio video ID, older than the warn age since it was first seen  -> warn
--   the same past the alert age                                                         -> alert
--   its signed media links expire within the expiry window                              -> final
--   (the minimum age applies to 'final' too; items first seen in a backfill never alert)
-- 'since' keeps its start when warn escalates to alert, as PR #14 does. Returns the number of changes.
create or replace function public.ingest_evaluate_watch(p_now timestamptz default now())
returns int language plpgsql security definer set search_path = '' as $$
declare
  s public.ingest_settings;
  n int;
begin
  select * into s from public.ingest_settings where id = 1;

  with computed as (
    select i.id,
           i.watch_state as old_state,
           i.watch_since as old_since,
           case
             when i.source <> 'feed'
               or p_now - i.first_seen_at < make_interval(secs => s.watch_warn_hours * 3600)
               or (i.feed_pub_date is not null
                   and i.first_seen_at - i.feed_pub_date > make_interval(secs => s.watch_backfill_grace_hours * 3600))
               or exists (select 1 from public.frequency_videos f where f.feed_guid = i.feed_guid and f.video_id is not null)
               then 'ok'
             when i.media_expires_at > p_now
              and i.media_expires_at - p_now <= make_interval(secs => s.watch_expiry_hours * 3600)
               then 'final'
             when p_now - i.first_seen_at >= make_interval(secs => s.watch_alert_hours * 3600)
               then 'alert'
             else 'warn'
           end as new_state
    from public.ingest_items i
  ), changed as (
    update public.ingest_items i
    set watch_state = c.new_state,
        watch_since = case when c.new_state = 'ok' then null
                           when c.old_state = 'warn' and c.new_state = 'alert' then coalesce(c.old_since, p_now)
                           else p_now end,
        watch_evaluated_at = p_now,
        updated_by = 'Ingest watch'
    from computed c
    where i.id = c.id and c.new_state is distinct from c.old_state
    returning i.id, i.watch_state, i.first_seen_at
  ), logged as (
    insert into public.ingest_events (occurred_at, actor, action, item_id, details)
    select p_now, 'Ingest watch', 'MRSS ingest ' || ch.watch_state, ch.id,
           'No Frequency Studio video ID after ' || floor(extract(epoch from p_now - ch.first_seen_at) / 3600)::int || 'h'
           || case when ch.watch_state = 'final'
                   then '; media link expires within ' || s.watch_expiry_hours::int || 'h' else '' end
    from changed ch where ch.watch_state <> 'ok'
    returning 1
  )
  select count(*) into n from changed;

  return n;
end $$;

revoke execute on function public.ingest_evaluate_watch(timestamptz) from public, anon, authenticated;

-- Every 15 minutes: the feed sync's cadence. Re-running cron.schedule with the same name replaces the job.
select cron.schedule('ingest-watch', '*/15 * * * *', $$ select public.ingest_evaluate_watch() $$);

-- ── Resolved items ────────────────────────────────────────────────────────
-- Title, series and numbers come from titles/series; the feed's copies are only fallbacks.
-- title_id is null when the GUID isn't a plain UUID (a suffixed re-ingest GUID) or the title isn't in
-- Studio; has_title_record is what updatedInMT approximated.
create or replace view public.ingest_items_resolved with (security_invoker = true) as
select
  i.*,
  t.id                                         as title_id,
  coalesce(t.title, i.feed_title)              as display_title,
  coalesce(se.name, i.feed_series_title)       as display_series,
  t.season_number,
  t.episode_number,
  t.rating,
  t.duration_minutes,
  t.licensor_id,
  (t.id is not null)                           as has_title_record,
  f.video_id                                   as frequency_video_id,
  f.status                                     as frequency_status,
  f.programs                                   as frequency_programs,
  f.ad_breaks                                  as frequency_ad_breaks,
  f.checked_at                                 as frequency_checked_at,
  (cardinality(i.feed_cue_points_ms) > 0 or coalesce(f.ad_breaks, 0) > 0) as has_ad_breaks,
  (i.status <> 'Done' and i.first_seen_at < now() - make_interval(days => st.backlog_days)) as is_backlog
from public.ingest_items i
cross join public.ingest_settings st
left join public.titles t
  on i.feed_guid ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 and t.id = i.feed_guid::uuid and t.deleted_at is null
left join public.series se on se.id = t.series_id
left join public.frequency_videos f on f.feed_guid = i.feed_guid;

-- ── Access ────────────────────────────────────────────────────────────────
-- The app (service role) reads everything (default privileges) and writes the tracker tables.
grant insert, update on public.ingest_channels, public.ingest_items, public.ingest_settings,
  public.frequency_videos to service_role;
grant update (status, resolved_at, resolved_by) on public.ingest_failures to service_role;
grant insert on public.ingest_events to service_role;
grant execute on function public.ingest_report_failure(uuid, timestamptz, text, text, text, text, text, text, text),
  public.ingest_evaluate_watch(timestamptz) to service_role;

-- The Mac mini signs in as ingest_mini (login and password are set by the owner, outside migrations).
-- It never holds the service-role key. It can write the ledger mirror and report failures, nothing else.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'ingest_mini') then
    create role ingest_mini nologin noinherit;
  end if;
end $$;

grant usage on schema public to ingest_mini;
grant select, insert, update on public.ledger_work_items, public.ledger_replication to ingest_mini;
grant select, insert on public.ledger_stage_events to ingest_mini;
grant select on public.frequency_videos to ingest_mini;   -- media retention's evidence check, read-only
grant execute on function public.ingest_report_failure(uuid, timestamptz, text, text, text, text, text, text, text)
  to ingest_mini;

-- RLS is on everywhere (repo convention). ingest_mini doesn't bypass it, so it gets explicit policies.
drop policy if exists ingest_mini_all on public.ledger_work_items;
create policy ingest_mini_all on public.ledger_work_items for all to ingest_mini using (true) with check (true);
drop policy if exists ingest_mini_all on public.ledger_stage_events;
create policy ingest_mini_all on public.ledger_stage_events for all to ingest_mini using (true) with check (true);
drop policy if exists ingest_mini_all on public.ledger_replication;
create policy ingest_mini_all on public.ledger_replication for all to ingest_mini using (true) with check (true);
drop policy if exists ingest_mini_read on public.frequency_videos;
create policy ingest_mini_read on public.frequency_videos for select to ingest_mini using (true);
