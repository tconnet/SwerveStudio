-- Frequency workflow: Not in Frequency → In MRSS feed → Program created → Program validated.
--   In MRSS feed       set when the title is added to its channel's MRSS feed
--   Program created    set when the Frequency program is created (ingest task / API; platform_ref = program id)
--   Program validated  set by an operator on the title page after checking the program
-- "In Frequency" (never used) becomes "Program created", so any row on it keeps its place.
update public.platform_statuses s set code = 'program_created', label = 'Program created', position = 3
from public.platforms p where p.id = s.platform_id and p.slug = 'frequency' and s.code = 'in_frequency';

insert into public.platform_statuses (platform_id, code, label, position)
select id, 'program_validated', 'Program validated', 4 from public.platforms where slug = 'frequency'
on conflict (platform_id, code) do nothing;
