-- PROTOTYPE BRANCH (tconnet/pipeline-prototype). Applied to the owner's dev project only.
-- Ad breaks as the pipeline measures them (design README §7, Q3): milliseconds plus the source
-- video's frame rate, so any platform's timecode can be derived at delivery. ad_break_frames stays
-- for titles entered by hand. ad_breaks_qc records whether a person has checked them, so pipeline
-- titles can skip the QC Programs queue. source says where a title came from.
alter table public.titles
  add column if not exists ad_breaks_ms      integer[],
  add column if not exists source_frame_rate numeric(8,3),
  add column if not exists ad_breaks_qc      text,
  add column if not exists source            text;
alter table public.titles
  add constraint titles_ad_breaks_qc_chk check (ad_breaks_qc is null or ad_breaks_qc in ('ai_suggested', 'qc_passed')),
  add constraint titles_source_frame_rate_chk check (source_frame_rate is null or source_frame_rate > 0);
alter table public.archived_titles
  add column if not exists ad_breaks_ms      integer[],
  add column if not exists source_frame_rate numeric(8,3),
  add column if not exists ad_breaks_qc      text,
  add column if not exists source            text;
