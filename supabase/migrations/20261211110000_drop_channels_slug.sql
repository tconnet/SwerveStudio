-- Channels are identified by id (the Schedule page's /schedule/<slug> names live in lib/schedule-time.ts).
alter table public.channels drop column if exists slug;
