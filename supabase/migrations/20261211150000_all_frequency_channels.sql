-- Every Frequency linear channel, named exactly as in Frequency (GET /2.0/cms/linear_channels, 2026-12-11).
-- New channels have no feed yet (feed_enabled stays false).
update public.channels set name = 'Meidas Touch Network (MTN)' where frequency_channel_id = 1742;

insert into public.channels (name, frequency_channel_id) values
  ('Huberman Lab', 1744),
  ('Swerve Combat', 253),
  ('Swerve Women’s Sports', 1013)
on conflict (frequency_channel_id) do update set name = excluded.name;
