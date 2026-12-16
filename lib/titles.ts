import "server-only";
import {
  ApiError, checkCountry, COUNTRY, dbError, genreNames, LOCKED_ID, LOCKED_NAMING, lockErrors, newSlingId, notFound, RATINGS,
  replaceGenres, resolveGenres, resolveLicensor, saveGenres, SLING_ID, softDelete, throwIfErrors, validate, validateUpdate,
  type Spec,
} from "./api";
import { db } from "./db";
import { feedChannelFor, sendToFrequency, type PublishResult } from "./frequency-feeds";
import { mp4DurationSeconds } from "./mp4";
import { assetFilename, filePath } from "./naming";
import type { UpdateSource } from "./platforms";
import { prepareTitleAssets, type AssetInput } from "./title-assets";
import { head } from "./wasabi";

export const TITLE_TYPES = ["Movie", "Series", "Event", "Live Event"] as const;
export const SLING_CATEGORIES = ["MMA", "Bare Knuckle", "Boxing", "Movies / Documentries", "Pub Sports", "Other Sports", "Podcasts"] as const;

export const TITLE_SPEC: Spec = {
  id: { type: "uuid" }, // Title GUID; generated when not given
  title: { type: "text", required: true, max: 300 },
  type: { type: "text", oneOf: TITLE_TYPES },
  series_id: { type: "uuid" },
  series: { type: "text" }, // or the series' name (exact, ignoring case)
  season_number: { type: "int", min: 0 },
  episode_number: { type: "int", min: 0 },
  licensor_id: { type: "uuid" },
  licensor: { type: "text" }, // or the licensor's name or code; defaults to the series' licensor
  synopsis: { type: "text", max: 250 },
  short_synopsis: { type: "text", max: 110 },
  rating: { type: "text", oneOf: RATINGS },
  duration_minutes: { type: "number", min: 0 },
  release_date: { type: "date" },
  country_of_origin: { type: "text", pattern: COUNTRY },
  tags: { type: "textList", clearAs: "emptyList" }, // not null in the database
  genres: { type: "textList" }, // Roku genre names, in order
  main_cast: { type: "text" },
  file_path: { type: "text" },
  asset_filename: { type: "text" },
  original_video_filename: { type: "text" },
  original_captions_filename: { type: "text" },
  original_art_filename: { type: "text" },
  textless_art_filename: { type: "text" },
  vertical_art_filename: { type: "text" },
  tms_id: { type: "text" },
  ad_break_frames: { type: "textList", pattern: [/^\d{2}:[0-5]\d:[0-5]\d;[0-2]\d$/, "a timecode HH:MM:SS;FF"] },
  sling_id: { type: "text", pattern: SLING_ID },
  sling_category: { type: "text", oneOf: SLING_CATEGORIES },
  analytics_category: { type: "text" },
  deal_id: { type: "uuid" }, // deals.id
  // PROTOTYPE (design README §7, Q3): ad breaks as the pipeline measures them.
  source_frame_rate: { type: "number", min: 0 }, // the source video's fps, so frames can be derived from ad_breaks_ms
  ad_breaks_qc: { type: "text", oneOf: ["ai_suggested", "qc_passed"] },
  source: { type: "text", max: 40 }, // where the title came from, e.g. "ingest-platform"
};

// ad_breaks_ms: whole milliseconds, ascending, no duplicates. Validated by hand: the spec has no integer-list type.
function parseAdBreaksMs(v: unknown): number[] | undefined {
  if (v === undefined) return undefined;
  if (v === null) return [];
  if (!Array.isArray(v) || !v.every((n) => Number.isInteger(n) && n >= 0))
    throw new ApiError(400, "Some fields are invalid.", { ad_breaks_ms: "Must be a list of whole milliseconds (0 or more)." });
  return [...new Set(v as number[])].sort((a, b) => a - b);
}
// source_files: the pipeline's Wasabi keys for the video, captions and thumbnail.
function parseSourceFiles(v: unknown): AssetInput["source_files"] | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "object" || Array.isArray(v)) throw new ApiError(400, "Some fields are invalid.", { source_files: "Must be an object with video, captions and thumbnail keys." });
  const o = v as Record<string, unknown>;
  const key = (k: string): string | null => {
    if (o[k] == null) return null;
    if (typeof o[k] === "string" && /^\S{3,500}$/.test(o[k] as string)) return o[k] as string;
    throw new ApiError(400, "Some fields are invalid.", { source_files: `${k} must be a Wasabi object key.` });
  };
  const out = { video: key("video"), captions: key("captions"), thumbnail: key("thumbnail") };
  if (!out.video) throw new ApiError(400, "Some fields are invalid.", { source_files: "video is required." });
  return out;
}

// series (a name) → series_id. Throws a 400 when no active series has that name, or several do.
async function resolveSeriesName(values: Record<string, unknown>) {
  if (!("series" in values)) return;
  const name = values.series;
  delete values.series;
  if (name == null || values.series_id) return;
  const r = await db().from("series").select("id").ilike("name", String(name).replace(/[%_\\]/g, "\\$&")).is("deleted_at", null).limit(2);
  if (r.error) dbError(r.error);
  if (r.data.length !== 1)
    throw new ApiError(400, "Some fields are invalid.", { series: r.data.length ? `Several series are named "${name}". Send series_id.` : `No series named "${name}".` });
  values.series_id = r.data[0].id;
}

// Validates and saves a new title (and its genres). Throws ApiError for anything the caller got wrong.
// Used by POST /api/titles and the Ingest Titles form.
// send_to_frequency: true also adds it to its licensor's primary channel MRSS feed (lib/frequency-feeds.ts).
export async function createTitle(input: Record<string, unknown>, opts: { by: string; source: UpdateSource }) {
  const { send_to_frequency: send, ad_breaks_ms: adBreaksMsIn, source_files: sourceFilesIn, ...body } = input;
  if (send !== undefined && typeof send !== "boolean")
    throw new ApiError(400, "Some fields are invalid.", { send_to_frequency: "Must be true or false." });
  const adBreaksMs = parseAdBreaksMs(adBreaksMsIn);
  const sourceFiles = parseSourceFiles(sourceFilesIn);
  const { values, errors } = validate(body, TITLE_SPEC);
  throwIfErrors(errors);
  if (adBreaksMs !== undefined) values.ad_breaks_ms = adBreaksMs;
  await resolveSeriesName(values);

  const { licensor, genres: genreNames, ...row } = values;
  let series: { id: string; name: string; licensor_id: string | null; background_art_filename: string | null; vertical_art_filename: string | null } | null = null;
  if (row.series_id) {
    const res = await db().from("series").select("id, name, licensor_id, background_art_filename, vertical_art_filename").eq("id", row.series_id as string).is("deleted_at", null).maybeSingle();
    if (res.error) dbError(res.error);
    if (!res.data) throw new ApiError(400, "Some fields are invalid.", { series_id: "No series with this id." });
    series = res.data;
  }
  if (row.deal_id) {
    const res = await db().from("deals").select("id").eq("id", row.deal_id as string).maybeSingle();
    if (res.error) dbError(res.error);
    if (!res.data) throw new ApiError(400, "Some fields are invalid.", { deal_id: "No deal with this id." });
  }
  row.licensor_id = (await resolveLicensor(values.licensor_id, licensor)) ?? series?.licensor_id ?? null;
  if (row.country_of_origin) row.country_of_origin = await checkCountry(row.country_of_origin, "country_of_origin");
  const genres = await resolveGenres(genreNames);
  // Checked before anything is saved or moved, so a title isn't created when it can't be sent.
  if (send) await feedChannelFor(row.licensor_id as string | null);

  // Generated when not given: Title GUID, Sling ID, and the Master Tracker's asset filename / file path.
  row.id ??= crypto.randomUUID();
  row.sling_id ??= await newSlingId();
  if (!row.asset_filename || !row.file_path) {
    let lic: { name: string; code: string | null } | null = null;
    if (row.licensor_id) {
      const res = await db().from("licensors").select("name, code").eq("id", row.licensor_id as string).single();
      if (res.error) dbError(res.error);
      lic = res.data;
    }
    const naming = {
      title: String(row.title), licensor: lic, seriesName: series?.name,
      season: row.season_number as number | undefined, episode: row.episode_number as number | undefined,
    };
    row.asset_filename ??= assetFilename(naming);
    row.file_path ??= filePath(naming);
  }
  // Textless and vertical art default to the series' background and vertical art.
  row.textless_art_filename ??= series?.background_art_filename ?? null;
  row.vertical_art_filename ??= series?.vertical_art_filename ?? null;

  // All the title's files must be in Wasabi; misplaced or originally-named ones are moved into place first.
  const files = await prepareTitleAssets({ ...(row as unknown as AssetInput), source_files: sourceFiles ?? null });
  Object.assign(row, files.art);
  await files.run();

  // Duration, when not given: read from the video's MP4 header in Wasabi (left empty if it can't be read).
  if (row.duration_minutes == null) {
    const key = `${String(row.file_path).replace(/^\/+/, "").replace(/\/*$/, "/")}${row.asset_filename}.mp4`;
    try {
      const size = await head(key);
      const seconds = size ? await mp4DurationSeconds(key, size) : null;
      if (seconds) row.duration_minutes = Math.round((seconds / 60) * 100) / 100;
    } catch (e) {
      console.error("Couldn't read the video's duration", key, e instanceof Error ? e.message : e);
    }
  }

  const { data, error } = await db().from("titles").insert(row).select().single();
  if (error) dbError(error);
  await saveGenres("title_genres", "title_id", "titles", data.id, genres);
  // The title is saved either way; a feed that couldn't be uploaded is retried by the next publish.
  let frequency: PublishResult | undefined;
  if (send) {
    try {
      [frequency] = await sendToFrequency([data.id], opts.by, opts.source);
    } catch (e) {
      console.error("Sending to Frequency failed", e instanceof Error ? e.message : e);
      frequency = { channel: "", name: "", feed_url: null, items: 0, problems: [], published: false, error: e instanceof ApiError ? e.message : "Sending to Frequency failed." };
    }
  }
  return { ...data, genres: genres.map((g) => g.name), files_moved: files.moves, ...(frequency ? { frequency } : {}) } as Record<string, unknown> & { id: string };
}

// Fields an update can't change. The title itself is only part of the asset filename when the title
// isn't an episode (episodes are named SxxEyy), so episodes can be renamed.
export function lockedTitleFields(t: { series_id: unknown; season_number: unknown; episode_number: unknown }): Record<string, string> {
  const isEpisode = !!t.series_id && t.season_number != null && t.episode_number != null;
  return {
    id: LOCKED_ID, sling_id: LOCKED_ID,
    series_id: LOCKED_NAMING, season_number: LOCKED_NAMING, episode_number: LOCKED_NAMING, licensor_id: LOCKED_NAMING,
    asset_filename: LOCKED_NAMING, file_path: LOCKED_NAMING,
    ...(isEpisode ? {} : { title: LOCKED_NAMING }),
  };
}

// Changes the given fields of an active title. Used by PATCH /api/titles/:id and the Edit title page.
export async function updateTitle(id: string, body: Record<string, unknown>) {
  const cur = await db().from("titles").select("*").eq("id", id).is("deleted_at", null).maybeSingle();
  if (cur.error) dbError(cur.error);
  if (!cur.data) throw notFound("title");
  const current = cur.data as Record<string, unknown>;

  const { values, errors } = validateUpdate(body, TITLE_SPEC);
  throwIfErrors(errors);
  await resolveSeriesName(values);
  if ("licensor" in values) {
    values.licensor_id = values.licensor ? await resolveLicensor(undefined, values.licensor) : null;
    delete values.licensor;
  }
  const locked = lockedTitleFields(current as Parameters<typeof lockedTitleFields>[0]);
  throwIfErrors(lockErrors(values, current, locked));
  for (const key of Object.keys(locked)) delete values[key]; // unchanged if we got here

  const { genres: names, ...row } = values;
  if (row.country_of_origin) row.country_of_origin = await checkCountry(row.country_of_origin, "country_of_origin");
  if (row.deal_id) {
    const res = await db().from("deals").select("id").eq("id", row.deal_id as string).maybeSingle();
    if (res.error) dbError(res.error);
    if (!res.data) throw new ApiError(400, "Some fields are invalid.", { deal_id: "No deal with this id." });
  }
  const genres = names === undefined ? undefined : await resolveGenres(names);

  let data = current;
  if (Object.keys(row).length) {
    const res = await db().from("titles").update(row).eq("id", id).select().single();
    if (res.error) dbError(res.error);
    data = res.data;
  }
  // Keep the previous name, like the Master Tracker's renamed titles.
  if (row.title && row.title !== current.title) {
    const res = await db().from("renamed_titles").upsert({ title_id: id, old_title: current.title }, { ignoreDuplicates: true });
    if (res.error) dbError(res.error);
  }
  if (genres) await replaceGenres("title_genres", "title_id", id, genres);
  return { ...data, genres: genres ? genres.map((g) => g.name) : await genreNames("title_genres", "title_id", id) };
}

export async function deleteTitle(id: string, by: string) {
  return softDelete("titles", "title", id, by);
}
