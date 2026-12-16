-- Frequency reads The Bulwark's feed from metaFiles/Frequency/the-bulwark.xml (not bulwark.xml).
update public.channels set feed_file = 'the-bulwark.xml' where frequency_channel_id = 1743;
