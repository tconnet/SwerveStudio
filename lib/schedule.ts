import "server-only";
import { requireUser } from "./auth";
import { db } from "./db";
import { frequencyConfigured, frequencyGet } from "./frequency";
import { addDays, CHANNELS, daysBetween, etDate, etMinutes, type AgeClass, type Airing, type ChannelSlug } from "./schedule-time";

export * from "./schedule-time";

// Linear channel schedules from Frequency, with each airing colored by how fresh it is.
//
// Sources:
// - Frequency's public EPG file per channel (no login): https://static.frequency.com/studio/epg/<id>.json.
//   It holds about 15 days, starting shortly before now; Frequency caches it for up to 30 minutes.
// - For anything before that, Frequency Studio's schedule API (lib/frequency.ts, needs the FREQUENCY_* login).
// Release date and licensor come from the tracker (videoIdPartner = Title GUID); for videos not in the
// tracker yet, the release date is Frequency's publish date and the licensor comes from the series name.



type EpgItem = {
  start: string; end: string; programType: string; title: string; titleInternal?: string | null;
  videoIdPartner?: string | null; series?: string | null; season?: number | null; episode?: number | null;
  videoPublishDate?: string | null; more?: { qualifiers?: string[] } | null; videoId?: string | null;
};

// An item from Studio's schedule API (GET /2.1/cms/linear_channels/<id>/schedule), only the fields used here.
type StudioItem = {
  start_time: string; end_time: string; type_of_program: string; title: string | null; title_override?: string | null;
  internal_title?: string | null; video_id?: string | null; video_source_id?: string | null;
  series?: { title?: string | null } | null; season?: { season_number?: string | null } | null;
  episode?: { episode_number?: string | null } | null;
};

const num = (v: string | null | undefined) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
function fromStudio(x: StudioItem, publishDates: Map<string, string>): EpgItem {
  return {
    start: x.start_time, end: x.end_time, programType: x.type_of_program, title: x.title_override || x.title || "",
    titleInternal: x.internal_title, videoIdPartner: x.video_source_id, series: x.series?.title ?? null,
    season: num(x.season?.season_number), episode: num(x.episode?.episode_number),
    videoPublishDate: x.video_id ? publishDates.get(x.video_id) ?? null : null, videoId: x.video_id,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The UTC instant of midnight Eastern Time at the start of `day` (handles EST/EDT).
export function etMidnightUtc(day: string): Date {
  for (const h of [5, 4]) {
    const d = new Date(`${day}T0${h}:00:00Z`);
    if (etDate(d) === day && etMinutes(d) === 0) return d;
  }
  return new Date(`${day}T05:00:00Z`);
}
const apiTime = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z"); // Studio rejects milliseconds

export function mondayOf(day: string): string {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

// ── Classification ──────────────────────────────────────────────────────────
function kindOf(x: EpgItem): Airing["kind"] {
  if (x.programType === "LIVE_STREAM" || x.more?.qualifiers?.includes("Live")) return "live";
  // Slots that a live show or a new episode fills: "Premiere Placeholder", "Hot Topics - LIVE backup", ...
  if (/placeholder|backup/i.test(x.titleInternal ?? "")) return "premiere";
  return "vod";
}

export function ageClass(kind: Airing["kind"], ageDays: number | null, primary: boolean): AgeClass {
  if (kind !== "vod") return "live";
  if (ageDays === null) return "unknown";
  if (ageDays <= 3) return primary ? "fresh-primary" : "fresh-secondary";
  if (ageDays <= 7) return "week";
  return "old";
}

// ── Data ────────────────────────────────────────────────────────────────────
export const WEEKS_BACK = 26; // how far back the week arrows go (Studio API)

export type WeekSchedule = {
  airings: Airing[];
  epg: { from: string; to: string; fetchedAt: string }; // what the public file covers
  // Days before the public file: "studio" = loaded from Studio's API, "not-configured" = no Frequency login set,
  // "error" = Studio's API failed (message in pastError), "not-needed" = the week is all in the public file.
  past: "studio" | "not-configured" | "error" | "not-needed";
  pastError?: string;
};

export async function getWeekSchedule(slug: ChannelSlug, monday: string): Promise<WeekSchedule> {
  await requireUser();
  const channel = CHANNELS[slug];
  const res = await fetch(`https://static.frequency.com/studio/epg/${channel.frequencyId}.json`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Frequency's schedule for ${channel.name} didn't load (HTTP ${res.status}).`);
  const body = (await res.json()) as { schedule?: EpgItem[]; output?: { start?: string; end?: string; query?: string } };
  const epgItems = (body.schedule ?? []).filter((x) => x.start && x.end).sort((a, b) => a.start.localeCompare(b.start));
  const epgFrom = epgItems[0]?.start ?? new Date().toISOString();
  const epg = { from: epgFrom, to: epgItems.at(-1)?.end ?? epgFrom, fetchedAt: body.output?.query ?? new Date().toISOString() };

  const weekStart = etMidnightUtc(monday), weekEnd = etMidnightUtc(addDays(monday, 7));
  const inWeek = (x: EpgItem) => Date.parse(x.start) < weekEnd.getTime() && Date.parse(x.end) > weekStart.getTime();
  const items = epgItems.filter(inWeek);

  // Days before the public file: Studio's schedule API.
  let past: WeekSchedule["past"] = "not-needed";
  let pastError: string | undefined;
  if (weekStart.getTime() < Date.parse(epgFrom)) {
    if (!frequencyConfigured()) past = "not-configured";
    else {
      try {
        const to = new Date(Math.min(weekEnd.getTime(), Date.parse(epgFrom)));
        const from = new Date(weekStart.getTime() - 6 * 3600_000); // catch a program running past midnight
        const data = await frequencyGet<{ schedules?: StudioItem[] }>(
          `/2.1/cms/linear_channels/${channel.frequencyId}/schedule?from=${apiTime(from)}&to=${apiTime(to)}`,
        );
        const publishDates = new Map(epgItems.filter((x) => x.videoId && x.videoPublishDate).map((x) => [x.videoId!, x.videoPublishDate!]));
        const older = (data.schedules ?? []).map((x) => fromStudio(x, publishDates)).filter((x) => x.start < epgFrom && inWeek(x));
        items.unshift(...older.sort((a, b) => a.start.localeCompare(b.start)));
        past = "studio";
      } catch (e) {
        past = "error";
        pastError = e instanceof Error ? e.message : String(e);
        console.error("Frequency Studio schedule:", pastError);
      }
    }
  }
  return { airings: await enrich(withoutBackups(items), channel.primaryLicensor), epg, past, pastError };
}

// Live shows have a VOD backup in their slot ("Hot Topics - LIVE backup") that plays until the stream starts.
// When the live stream is scheduled, the backup is hidden and the live block covers the whole slot.
// Without a live stream (e.g. upcoming days), the backup stays: it stands for the live slot.
const isBackup = (x: EpgItem) => x.programType !== "LIVE_STREAM" && /backup/i.test(x.titleInternal ?? "");
export function withoutBackups(items: EpgItem[]): EpgItem[] {
  const MINUTE = 60_000;
  const live = items.filter((x) => kindOf(x) === "live").map((x) => ({ ...x }));
  const liveSet = new Map(items.filter((x) => kindOf(x) === "live").map((x, i) => [x, live[i]]));
  const out: EpgItem[] = [];
  for (const x of items) {
    if (isBackup(x)) {
      const bStart = Date.parse(x.start), bEnd = Date.parse(x.end);
      const l = live.find((l) => Date.parse(l.start) <= bEnd + MINUTE && Date.parse(l.end) >= bStart - MINUTE);
      if (l) {
        if (x.start < l.start) l.start = x.start;
        if (x.end > l.end) l.end = x.end;
        continue;
      }
    }
    out.push(liveSet.get(x) ?? x);
  }
  return out;
}

// Adds tracker data (release date, licensor) and the age color to each scheduled item.
async function enrich(items: EpgItem[], primaryLicensor: string): Promise<Airing[]> {
  const tracker = await trackerInfo(items);
  const trackerTitle = (x: EpgItem) => {
    const guid = x.videoIdPartner && UUID.test(x.videoIdPartner) ? x.videoIdPartner.toLowerCase() : null;
    return guid ? { guid, t: tracker.titles.get(guid) } : { guid, t: undefined };
  };
  // Licensor of each Frequency series, from its episodes that are in the tracker (for episodes that aren't yet).
  const seriesFromEpisodes = new Map<string, string>();
  for (const x of items) {
    const lic = trackerTitle(x).t?.licensor;
    if (lic && x.series?.trim()) seriesFromEpisodes.set(x.series.trim().toLowerCase(), lic);
  }

  return items.map((x): Airing => {
    const kind = kindOf(x);
    const { guid, t } = trackerTitle(x);
    const series = x.series?.trim() || null;
    const key = series?.toLowerCase();
    const licensor = t?.licensor ?? (key ? seriesFromEpisodes.get(key) ?? tracker.seriesLicensor.get(key) ?? null : null);
    const releaseDate = t?.releaseDate ?? (kind === "vod" ? x.videoPublishDate?.slice(0, 10) ?? null : null);
    const ageDays = releaseDate ? Math.max(0, daysBetween(releaseDate, etDate(x.start))) : null;
    const primary = licensor?.toLowerCase() === primaryLicensor.toLowerCase();
    return {
      start: x.start, end: x.end, title: x.title, series, season: x.season ?? null, episode: x.episode ?? null, kind,
      releaseDate, releaseSource: t?.releaseDate ? "tracker" : releaseDate ? "frequency" : null,
      licensor, ageDays, ageClass: ageClass(kind, ageDays, primary), titleId: t ? guid : null,
    };
  });
}

// Series names differ a little between Frequency and the tracker ("Receipts by Catherine Rampell" vs
// "Receipts with Catherine Rampell"): match the meaningful words in order, any case.
const STOP_WORDS = new Set(["the", "a", "an", "by", "with", "and", "of", "w"]);
export function seriesPattern(name: string): string {
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !STOP_WORDS.has(w));
  return `%${(words.length ? words : [name.toLowerCase()]).join("%")}%`;
}

// Release date and licensor of the scheduled videos that are in the tracker, and licensors by series name.
async function trackerInfo(items: EpgItem[]) {
  const guids = [...new Set(items.map((x) => x.videoIdPartner?.toLowerCase()).filter((g): g is string => !!g && UUID.test(g)))];
  const seriesNames = [...new Set(items.map((x) => x.series?.trim()).filter((s): s is string => !!s))];

  const [titles, licensors, series] = await Promise.all([
    guids.length ? db().from("titles").select("id, release_date, licensor_id, series_id").in("id", guids) : { data: [], error: null },
    db().from("licensors").select("id, name"),
    Promise.all(seriesNames.map((n) =>
      db().from("series").select("id, name, licensor_id").ilike("name", seriesPattern(n)).is("deleted_at", null).not("licensor_id", "is", null).limit(1),
    )),
  ]);
  for (const r of [titles, licensors, ...series]) if (r.error) throw new Error(r.error.message);

  const licensorName = new Map((licensors.data ?? []).map((l) => [l.id as string, l.name as string]));
  type SeriesRow = { id: string; name: string; licensor_id: string | null };
  const seriesRows = series.map((r) => (r.data?.[0] ?? null) as SeriesRow | null);
  // Titles' own series, for titles without a licensor of their own.
  const titleRows = (titles.data ?? []) as { id: string; release_date: string | null; licensor_id: string | null; series_id: string | null }[];
  const missingSeries = [...new Set(titleRows.filter((t) => !t.licensor_id && t.series_id).map((t) => t.series_id!))];
  const extra = missingSeries.length ? await db().from("series").select("id, name, licensor_id").in("id", missingSeries) : { data: [], error: null };
  if (extra.error) throw new Error(extra.error.message);
  const seriesById = new Map([...seriesRows.filter((s) => s !== null), ...((extra.data ?? []) as SeriesRow[])].map((s) => [s.id, s]));

  const lic = (id: string | null | undefined) => (id ? licensorName.get(id) ?? null : null);
  return {
    titles: new Map(titleRows.map((t) => [t.id, {
      releaseDate: t.release_date,
      licensor: lic(t.licensor_id) ?? lic(t.series_id ? seriesById.get(t.series_id)?.licensor_id : null),
    }])),
    // Keyed by Frequency's series name (the tracker's may be spelled a little differently).
    seriesLicensor: new Map(seriesNames.flatMap((n, i) => (seriesRows[i] ? [[n.toLowerCase(), lic(seriesRows[i]!.licensor_id)] as const] : []))),
  };
}

// ── Recent episodes ─────────────────────────────────────────────────────────
export type RecentTitle = {
  id: string; title: string; series: string | null; season: number | null; episode: number | null;
  releaseDate: string | null; licensor: string | null;
  frequencyUrl: string | null; // the video's details page in Frequency Studio, once its program exists
};

// The newest titles of the series in the channel's programming protocol (protocol series linked to a tracker
// series). Channels without a protocol fall back to the series airing this week plus the channel's own licensor.
// Released by the end of the week shown (so past weeks list what was new then), newest first.
export async function recentChannelTitles(slug: ChannelSlug, airings: Airing[], until: string, limit = 25): Promise<RecentTitle[]> {
  await requireUser();
  const or = (await protocolSeriesFilter(slug)) ?? (await airingSeriesFilter(slug, airings));
  if (!or) return [];

  const { data, error } = await db()
    .from("titles")
    .select("id, title, series_id, season_number, episode_number, release_date, licensor:licensors(name)")
    .is("deleted_at", null)
    .or(or)
    .lte("release_date", until)
    .order("release_date", { ascending: false })
    .order("episode_number", { ascending: false, nullsFirst: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as {
    id: string; title: string; series_id: string | null; season_number: number | null; episode_number: number | null;
    release_date: string | null; licensor: { name: string } | null;
  }[];
  const sIds = [...new Set(rows.map((r) => r.series_id).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (sIds.length) {
    const r = await db().from("series").select("id, name").in("id", sIds);
    for (const s of r.data ?? []) names.set(s.id as string, s.name as string);
  }
  const urls = new Map<string, string>();
  if (rows.length) {
    const r = await db().from("title_platforms").select("title_id, platform_url, platform:platforms!inner(slug)")
      .eq("platform.slug", "frequency").in("title_id", rows.map((x) => x.id)).not("platform_url", "is", null);
    if (r.error) throw new Error(r.error.message);
    // The stored link opens the video's linear program; swap that part for the video's General (details) page.
    for (const x of r.data ?? []) urls.set(x.title_id as string, (x.platform_url as string).replace(/\/linear(\/.*)?$/, "/general"));
  }
  return rows.map((r) => ({
    id: r.id, title: r.title, series: r.series_id ? names.get(r.series_id) ?? null : null,
    season: r.season_number, episode: r.episode_number, releaseDate: r.release_date?.slice(0, 10) ?? null, licensor: r.licensor?.name ?? null,
    frequencyUrl: urls.get(r.id) ?? null,
  }));
}

// The tracker series of the channel's programming protocol, as a titles filter. Null when the channel has no protocol.
async function protocolSeriesFilter(slug: ChannelSlug): Promise<string | null> {
  const ch = await db().from("channels").select("id").eq("frequency_channel_id", CHANNELS[slug].frequencyId).maybeSingle();
  if (ch.error) throw new Error(ch.error.message);
  if (!ch.data) return null;
  const p = await db().from("programming_protocols").select("id").eq("channel_id", ch.data.id).maybeSingle();
  if (p.error) throw new Error(p.error.message);
  if (!p.data) return null;
  const s = await db().from("protocol_series").select("name, series_id").eq("protocol_id", p.data.id);
  if (s.error) throw new Error(s.error.message);
  const rows = (s.data ?? []) as { name: string; series_id: string | null }[];
  // A protocol series uses its linked tracker series; unlinked ones are matched by name (exact first, else similar).
  const matched = await Promise.all(rows.filter((r) => !r.series_id).map(async (r) => {
    const m = await db().from("series").select("id, name").ilike("name", seriesPattern(r.name)).is("deleted_at", null);
    if (m.error) throw new Error(m.error.message);
    const found = (m.data ?? []) as { id: string; name: string }[];
    return (found.find((x) => x.name.toLowerCase() === r.name.toLowerCase()) ?? found[0])?.id ?? null;
  }));
  const ids = [...new Set([...rows.map((r) => r.series_id), ...matched].filter((x): x is string => !!x))];
  return ids.length ? `series_id.in.(${ids.join(",")})` : "";
}

// Fallback: series airing this week plus everything from the channel's own licensor.
async function airingSeriesFilter(slug: ChannelSlug, airings: Airing[]): Promise<string> {
  const ids = [...new Set(airings.map((a) => a.titleId).filter((x): x is string => !!x))];
  const [seriesRes, licRes] = await Promise.all([
    ids.length ? db().from("titles").select("series_id").in("id", ids.slice(0, 500)).not("series_id", "is", null) : { data: [], error: null },
    db().from("licensors").select("id").ilike("name", CHANNELS[slug].primaryLicensor).is("deleted_at", null).limit(1),
  ]);
  if (seriesRes.error) throw new Error(seriesRes.error.message);
  if (licRes.error) throw new Error(licRes.error.message);
  const seriesIds = [...new Set((seriesRes.data ?? []).map((r) => r.series_id as string))];
  const licensorId = licRes.data?.[0]?.id as string | undefined;
  return [seriesIds.length && `series_id.in.(${seriesIds.join(",")})`, licensorId && `licensor_id.eq.${licensorId}`].filter(Boolean).join(",");
}
