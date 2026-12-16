-- The Bulwark's MRSS feed is now written by Swerve Studio (metaFiles/Frequency/bulwark.xml).
update public.channels set feed_file = 'bulwark.xml', feed_enabled = true where frequency_channel_id = 1743;
