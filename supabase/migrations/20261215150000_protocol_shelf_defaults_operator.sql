-- Programming protocols, Dec 15 rule changes (Javi):
--   * Extended shelf life is no longer tied to weekdays: when content is thin (usually weekends and Mondays) a show's
--     titles can be scheduled up to its extended shelf life, on any day, before the fallback. ext_shelf_weekdays is deprecated.
--   * Defaults when a series doesn't set them: shelf life 3 days, extended shelf life 5 days (Don Lemon).
--   * "Prime 8–11 PM is Don Lemon shows only" is removed: each series' dayparts (air times) decide. prime_note is deprecated.
--   * The fallback emails the channel operator: operator_email.

alter table public.programming_protocols
  add column if not exists default_shelf_days     int not null default 3 check (default_shelf_days between 1 and 60),
  add column if not exists default_ext_shelf_days int check (default_ext_shelf_days between 1 and 60),  -- null = none
  add column if not exists operator_email         text check (operator_email is null or operator_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');

alter table public.programming_protocols
  drop constraint if exists programming_protocols_ext_defaults,
  add constraint programming_protocols_ext_defaults
    check (default_ext_shelf_days is null or default_ext_shelf_days > default_shelf_days);

-- ext_shelf_weekdays and prime_note are no longer read or written by the app. They stay for now so the version
-- deployed before this one keeps working while the new one rolls out; drop them in a later migration.
comment on column public.programming_protocols.ext_shelf_weekdays is 'Deprecated 2026-12-15: extended shelf life applies when content is thin, any day.';
comment on column public.programming_protocols.prime_note is 'Deprecated 2026-12-15: each series'' dayparts decide prime time.';

-- Don Lemon Channel (Frequency 1741): defaults 3 / 5, operator javi@swerve.tv.
update public.programming_protocols p
   set default_shelf_days = 3, default_ext_shelf_days = 5, operator_email = 'javi@swerve.tv', updated_by = 'migration 2026-12-15'
  from public.channels c
 where c.id = p.channel_id and c.frequency_channel_id = 1741;
