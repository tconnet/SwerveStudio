import "server-only";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ApiError, dbError } from "./api";
import { db } from "./db";
import { listPlatforms, resolvePlatformStatus, setPlatformStatus, type UpdateSource } from "./platforms";
import { BUCKET, head, s3 } from "./wasabi";

// MRSS feeds that Frequency ingests titles from, one per channel (channels.feed_file), next to Trey's feeds in
// S3 swervetitles/metaFiles/Frequency/ (served by CloudFront). A feed lists every title sent to the channel
// (frequency_feed_items); Frequency polls it and ingests the new ones. Format: the Frequency MRSS spec, as in Trey's feeds.
//
// S3 credentials: FEEDS_AWS_ACCESS_KEY_ID / FEEDS_AWS_SECRET_ACCESS_KEY / FEEDS_AWS_REGION (.env locally, Vercel live),
// optional FEEDS_S3_BUCKET (default swervetitles) and FEEDS_PUBLIC_BASE (the CloudFront address).
// A feed is written only when titles are sent to it (sendToFrequency) or it's published by hand (POST /api/frequency/feeds/:channel).
// Media links are signed Wasabi links valid for 7 days, long enough for Frequency (it polls every 15 minutes) to download them.

const FEEDS_BUCKET = process.env.FEEDS_S3_BUCKET || "swervetitles";
const FEEDS_PREFIX = "metaFiles/Frequency/";
const PUBLIC_BASE = (process.env.FEEDS_PUBLIC_BASE || "https://d16xme4va98i57.cloudfront.net").replace(/\/+$/, "");
const CATEGORY_SCHEME = "http://www.frequency.com/icd/category_scheme";

export type Channel = {
  id: string; name: string; frequency_channel_id: number;
  feed_file: string | null; feed_enabled: boolean; feed_category: string | null;
};
const CHANNEL_COLS = "id, name, frequency_channel_id, feed_file, feed_enabled, feed_category";

export const feedUrl = (c: Pick<Channel, "feed_file">) => (c.feed_file ? `${PUBLIC_BASE}/${FEEDS_PREFIX}${c.feed_file}` : null);
export const feedsConfigured = () => !!(process.env.FEEDS_AWS_ACCESS_KEY_ID && process.env.FEEDS_AWS_SECRET_ACCESS_KEY);

let feedsClient: S3Client | null = null;
function feedsS3() {
  feedsClient ??= new S3Client({
    region: process.env.FEEDS_AWS_REGION || "us-east-1",
    credentials: { accessKeyId: process.env.FEEDS_AWS_ACCESS_KEY_ID!, secretAccessKey: process.env.FEEDS_AWS_SECRET_ACCESS_KEY! },
  });
  return feedsClient;
}

export async function listChannels(): Promise<(Channel & { items: number; feed_url: string | null })[]> {
  const [c, items] = await Promise.all([
    db().from("channels").select(CHANNEL_COLS).order("name"),
    db().from("frequency_feed_items").select("channel_id"),
  ]);
  if (c.error) dbError(c.error);
  if (items.error) dbError(items.error);
  return (c.data as Channel[]).map((x) => ({ ...x, items: items.data.filter((i) => i.channel_id === x.id).length, feed_url: feedUrl(x) }));
}

export async function getChannel(id: string): Promise<Channel | null> {
  const r = await db().from("channels").select(CHANNEL_COLS).eq("id", id).maybeSingle();
  if (r.error) dbError(r.error);
  return r.data as Channel | null;
}

// A title's place in a feed, for its page: which channel, when it was sent, and the feed's last publish.
export async function getTitleFeed(titleId: string, licensorId: string | null) {
  const [item, lic] = await Promise.all([
    db().from("frequency_feed_items").select("requested_at, requested_by, channel:channels (*)").eq("title_id", titleId).maybeSingle(),
    licensorId ? db().from("licensors").select("channel:channels (*)").eq("id", licensorId).maybeSingle() : null,
  ]);
  if (item.error) dbError(item.error);
  if (lic?.error) dbError(lic.error);
  type Row = Channel & { feed_published_at: string | null; feed_error: string | null; feed_items: number | null };
  const channel = ((item.data?.channel ?? lic?.data?.channel) as unknown as Row | null) ?? null;
  return {
    sent: item.data ? { at: item.data.requested_at as string, by: item.data.requested_by as string | null } : null,
    channel: channel && {
      name: channel.name, feed_enabled: channel.feed_enabled, feed_url: feedUrl(channel),
      published_at: channel.feed_published_at, error: channel.feed_error,
    },
  };
}

// The licensor's primary channel, when its feed is written by Swerve Studio. Throws a 400 (on `field`) otherwise.
export async function feedChannelFor(licensorId: string | null | undefined, field = "send_to_frequency"): Promise<Channel> {
  const bad = (msg: string) => new ApiError(400, "Some fields are invalid.", { [field]: msg });
  if (!licensorId) throw bad("The title has no licensor, so there's no primary channel to send it to.");
  const r = await db().from("licensors").select(`name, channel:channels (${CHANNEL_COLS})`).eq("id", licensorId).single();
  if (r.error) dbError(r.error);
  const ch = r.data.channel as unknown as Channel | null;
  if (!ch) throw bad(`${r.data.name} has no primary channel. Set one on the licensor first.`);
  if (!ch.feed_enabled) throw bad(`${ch.name}'s MRSS feed isn't run by Swerve Studio yet${ch.feed_file ? ` (${ch.feed_file} is maintained elsewhere)` : ""}.`);
  return ch;
}

// ── XML ─────────────────────────────────────────────────────────────────────
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const tag = (name: string, value: unknown, attrs = "") => (value == null || value === "" ? "" : `<${name}${attrs}>${esc(value)}</${name}>`);

// "HH:MM:SS;FF" (30 fps) → milliseconds. The break at 00:00:00;00 is the pre-roll, not a cue point.
export function cuepointsMs(frames: string[] | null): string {
  return (frames ?? [])
    .map((f) => f.match(/^(\d{2}):(\d{2}):(\d{2});(\d{2})$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map(([, h, m, s, ff]) => (Number(h) * 3600 + Number(m) * 60 + Number(s)) * 1000 + Math.round((Number(ff) * 1000) / 30))
    .filter((ms) => ms > 0)
    .sort((a, b) => a - b)
    .join(",");
}

function rating(r: string | null): { scheme: string; value: string } | null {
  if (!r) return null;
  if (/^TV-/i.test(r)) return { scheme: "v-chip", value: r.toUpperCase() };
  return { scheme: "urn:mpaa", value: r.toUpperCase() === "PG13" ? "PG-13" : r.toUpperCase() };
}

function format(t: FeedTitle): { format: string; type: string } {
  if (t.type === "Movie") return { format: "Movie", type: "Movie" };
  if (t.type === "Event" || t.type === "Live Event") return { format: "Event", type: "Event" };
  return { format: "Show", type: "Episode" };
}

type FeedTitle = {
  id: string; title: string; type: string | null; synopsis: string | null; short_synopsis: string | null; release_date: string | null;
  rating: string | null; duration_minutes: number | null; country_of_origin: string | null; tags: string[] | null;
  season_number: number | null; episode_number: number | null; ad_break_frames: string[] | null; ad_breaks_ms: number[] | null;
  file_path: string | null; asset_filename: string | null; series_id: string | null;
  series: { id: string; name: string; synopsis: string | null; rating: string | null; country: string | null } | null;
};
const TITLE_COLS = "id, title, type, synopsis, short_synopsis, release_date, rating, duration_minutes, country_of_origin, tags, season_number, episode_number, ad_break_frames, ad_breaks_ms, file_path, asset_filename, series_id";

export type FeedProblem = { title_id: string; title: string; error: string };

// Signed for the start of today (UTC), so links don't change between publishes on the same day; 7 days is the SigV4 limit.
async function signed(key: string) {
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: 7 * 24 * 3600 - 60, signingDate: day });
}

async function itemXml(t: FeedTitle, channel: Channel): Promise<string> {
  if (!t.file_path || !t.asset_filename) throw new Error("No file path or asset filename.");
  const base = `${t.file_path.replace(/^\/+/, "").replace(/\/{2,}/g, "/").replace(/\/*$/, "/")}${t.asset_filename}`;
  const [videoSize, captionsSize, thumbSize] = await Promise.all([head(`${base}.mp4`), head(`${base}.srt`), head(`${base}.jpg`)]);
  if (videoSize == null) throw new Error(`${base}.mp4 isn't in Wasabi.`);
  if (thumbSize == null) throw new Error(`${base}.jpg isn't in Wasabi.`);
  const r = rating(t.rating ?? t.series?.rating ?? null);
  if (!r) throw new Error("No rating on the title or its series.");
  const description = t.synopsis || t.short_synopsis || t.series?.synopsis;
  if (!description) throw new Error("No synopsis.");
  const [video, captions, thumb] = await Promise.all([signed(`${base}.mp4`), captionsSize == null ? null : signed(`${base}.srt`), signed(`${base}.jpg`)]);
  const f = format(t);
  // Pipeline titles carry cue points in milliseconds already (design README §7, Q3); no frame round trip.
  const cues = t.ad_breaks_ms?.length
    ? [...new Set(t.ad_breaks_ms.filter((ms) => Number.isInteger(ms) && ms > 0))].sort((a, b) => a - b).join(",")
    : cuepointsMs(t.ad_break_frames);
  const duration = t.duration_minutes ? ` duration="${Math.round(Number(t.duration_minutes) * 60)}"` : "";
  return [
    "<item>",
    tag("title", t.title),
    tag("description", description),
    t.release_date ? tag("pubDate", new Date(t.release_date).toUTCString().replace("GMT", "+0000")) : "",
    tag("guid", t.id, ' isPermaLink="false"'),
    "<media:group>",
    `<media:content url="${esc(video)}" fileSize="${videoSize}" type="video/mp4" medium="video"${duration} lang="en" />`,
    `<media:thumbnail url="${esc(thumb)}" />`,
    captions ? `<media:subTitle type="application/srt" lang="en" href="${esc(captions)}" />` : "",
    "</media:group>",
    tag("media:category", channel.feed_category, ` scheme="${CATEGORY_SCHEME}"`),
    tag("media:keywords", (t.tags ?? []).join(", ")),
    tag("frequency:contentFormat", f.format),
    tag("frequency:contentType", f.type),
    tag("frequency:country", (t.country_of_origin || t.series?.country || "US").toUpperCase()),
    tag("media:rating", r.value, ` scheme="${r.scheme}"`),
    ...(t.series ? [
      tag("frequency:seriesGuid", t.series.id),
      tag("frequency:seriesTitle", t.series.name),
      tag("frequency:seriesDescription", t.series.synopsis),
      tag("frequency:season", t.season_number),
      tag("frequency:episode", t.episode_number),
      tag("frequency:periodicity", "Episodic"),
    ] : []),
    tag("frequency:cuepoints", cues),
    "</item>",
  ].join("");
}

// The channel's whole feed. Titles that can't be listed (missing file, rating, synopsis) are left out and reported.
export async function buildFeed(channel: Channel): Promise<{ xml: string; items: number; problems: FeedProblem[] }> {
  const ids: string[] = [];
  for (let from = 0; ; from += 1000) {
    const r = await db().from("frequency_feed_items").select("title_id").eq("channel_id", channel.id).order("requested_at", { ascending: false }).range(from, from + 999);
    if (r.error) dbError(r.error);
    ids.push(...r.data.map((x) => x.title_id));
    if (r.data.length < 1000) break;
  }
  const titles: FeedTitle[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const r = await db().from("titles").select(TITLE_COLS).in("id", ids.slice(i, i + 200)).is("deleted_at", null);
    if (r.error) dbError(r.error);
    titles.push(...(r.data as Omit<FeedTitle, "series">[]).map((t) => ({ ...t, series: null })));
  }
  // titles.series_id has no foreign key, so series are looked up separately.
  const seriesIds = [...new Set(titles.map((t) => t.series_id).filter((x): x is string => !!x))];
  const series = new Map<string, NonNullable<FeedTitle["series"]>>();
  for (let i = 0; i < seriesIds.length; i += 200) {
    const r = await db().from("series").select("id, name, synopsis, rating, country").in("id", seriesIds.slice(i, i + 200));
    if (r.error) dbError(r.error);
    for (const s of r.data) series.set(s.id, s);
  }
  for (const t of titles) t.series = series.get(t.series_id ?? "") ?? null;
  const order = new Map(ids.map((id, i) => [id, i]));
  titles.sort((a, b) => order.get(a.id)! - order.get(b.id)!); // newest request first

  const problems: FeedProblem[] = [];
  const items: string[] = [];
  for (let i = 0; i < titles.length; i += 20) {
    const batch = await Promise.all(titles.slice(i, i + 20).map(async (t) => {
      try {
        return await itemXml(t, channel);
      } catch (e) {
        problems.push({ title_id: t.id, title: t.title, error: e instanceof Error ? e.message : String(e) });
        return "";
      }
    }));
    items.push(...batch.filter(Boolean));
  }
  const xml = `<?xml version="1.0" encoding="utf-8"?>\n<rss xmlns:frequency="http://www.frequency.com/icd/namespace" xmlns:media="http://search.yahoo.com/mrss/" version="2.0"><channel>${tag("title", channel.name)}${tag("description", `${channel.name} titles sent from Swerve Studio.`)}${items.join("")}</channel></rss>\n`;
  return { xml, items: items.length, problems };
}

export type PublishResult = {
  channel: string; name: string; feed_url: string | null; items: number; problems: FeedProblem[]; published: boolean; error?: string;
};

// Builds the channel's feed and writes it to S3. Never throws for S3 trouble: the result says what happened,
// and is kept on the channel (feed_published_at, feed_error).
export async function publishFeed(channel: Channel): Promise<PublishResult> {
  const result = await upload(channel);
  const now = new Date().toISOString();
  const u = await db().from("channels").update(result.published
    ? { feed_published_at: now, feed_checked_at: now, feed_items: result.items, feed_error: null }
    : { feed_checked_at: now, feed_error: result.error ?? "Not uploaded." }).eq("id", channel.id);
  if (u.error) dbError(u.error);
  return result;
}

async function upload(channel: Channel): Promise<PublishResult> {
  const base = { channel: channel.id, name: channel.name, feed_url: feedUrl(channel) };
  if (!channel.feed_enabled || !channel.feed_file) return { ...base, items: 0, problems: [], published: false, error: "This channel's feed isn't run by Swerve Studio." };
  const { xml, items, problems } = await buildFeed(channel);
  if (!feedsConfigured()) return { ...base, items, problems, published: false, error: "The feeds' S3 key isn't set (FEEDS_AWS_ACCESS_KEY_ID, FEEDS_AWS_SECRET_ACCESS_KEY), so the feed wasn't uploaded." };
  try {
    await feedsS3().send(new PutObjectCommand({
      Bucket: FEEDS_BUCKET, Key: `${FEEDS_PREFIX}${channel.feed_file}`, Body: xml,
      ContentType: "application/rss+xml; charset=utf-8", CacheControl: "max-age=300",
    }));
    return { ...base, items, problems, published: true };
  } catch (e) {
    console.error("Feed upload failed", channel.name, (e as { name?: string }).name);
    return { ...base, items, problems, published: false, error: `Uploading to S3 failed (${(e as { name?: string }).name ?? "error"}).` };
  }
}

// Adds titles to their licensor's primary channel feed, marks them "In MRSS feed" for Frequency, and republishes the feed.
export async function sendToFrequency(titleIds: string[], by: string, source: UpdateSource): Promise<PublishResult[]> {
  const ids = [...new Set(titleIds.map((x) => x.toLowerCase()))];
  const r = await db().from("titles").select("id, title, licensor_id").in("id", ids).is("deleted_at", null);
  if (r.error) dbError(r.error);
  const missing = ids.filter((id) => !r.data.some((t) => t.id === id));
  if (missing.length) throw new ApiError(404, `No active title with id ${missing.slice(0, 5).join(", ")}.`);

  const channels = new Map<string, Channel>();
  const rows: { title_id: string; channel_id: string; requested_by: string }[] = [];
  for (const t of r.data) {
    const ch = await feedChannelFor(t.licensor_id, ids.length > 1 ? `title ${t.title}` : "send_to_frequency");
    channels.set(ch.id, ch);
    rows.push({ title_id: t.id, channel_id: ch.id, requested_by: by });
  }
  // Already-sent titles keep their first request.
  const ins = await db().from("frequency_feed_items").upsert(rows, { onConflict: "title_id", ignoreDuplicates: true });
  if (ins.error) dbError(ins.error);

  // Only titles without a Frequency program yet move to "In MRSS feed" (Program created / validated are kept).
  const platforms = await listPlatforms();
  const { platform } = resolvePlatformStatus(platforms, "frequency", "in_feed");
  const later = ["program_created", "program_validated"].map((code) => resolvePlatformStatus(platforms, "frequency", code).status!.id);
  const inFreq = await db().from("title_platforms").select("title_id").in("title_id", ids).eq("platform_id", platform.id).in("status_id", later);
  if (inFreq.error) dbError(inFreq.error);
  const already = new Set(inFreq.data.map((x) => x.title_id));
  const toMark = ids.filter((id) => !already.has(id));
  if (toMark.length) await setPlatformStatus({ titleIds: toMark, platform: "frequency", status: "in_feed", by, source });

  const out: PublishResult[] = [];
  for (const ch of channels.values()) out.push(await publishFeed(ch));
  return out;
}
