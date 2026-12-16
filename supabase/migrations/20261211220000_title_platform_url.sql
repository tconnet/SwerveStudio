-- A link to the title on the platform, e.g. its Frequency program page
-- (https://studio.frequency.com/manage/<account>/videos/<video id>/linear/<program id>).
alter table public.title_platforms add column if not exists platform_url text
  check (platform_url is null or (platform_url ~ '^https://' and char_length(platform_url) <= 500));
