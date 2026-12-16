import "server-only";
import { ApiError, dbError } from "./api";
import { db } from "./db";

// Where each title is on each VOD platform (tables platforms, platform_statuses, title_platforms, and the
// title_platform_events history written by a trigger). See supabase/migrations/20261208170000_title_platform_status.sql.

export type PlatformStatus = { id: string; code: string; label: string; position: number };
export type Platform = { id: string; slug: string; name: string; position: number; statuses: PlatformStatus[] };
export type UpdateSource = "app" | "api" | "vod" | "import";

export type TitlePlatform = {
  platform: { id: string; slug: string; name: string };
  status: { id: string; code: string; label: string } | null; // null: not tracked
  platform_ref: string | null;
  platform_url: string | null; // link to the title on the platform (Frequency: its program page)
  live_on: string | null;
  removed_on: string | null;
  notes: string | null;
  updated_at: string | null;
  updated_by: string | null;
  updated_source: UpdateSource | null;
};

export type PlatformEvent = {
  platform: string; from: string | null; to: string | null; changed_at: string; changed_by: string | null; source: string;
};

// Active platforms with their active statuses, in order.
export async function listPlatforms(): Promise<Platform[]> {
  const [p, s] = await Promise.all([
    db().from("platforms").select("id, slug, name, position").eq("active", true).order("position"),
    db().from("platform_statuses").select("id, platform_id, code, label, position").eq("active", true).order("position"),
  ]);
  if (p.error) dbError(p.error);
  if (s.error) dbError(s.error);
  return (p.data ?? []).map((x) => ({
    ...(x as Omit<Platform, "statuses">),
    statuses: (s.data ?? []).filter((y) => y.platform_id === x.id).map(({ id, code, label, position }) => ({ id, code, label, position })),
  }));
}

// Finds a platform by slug or name, and a status of it by code or label (both ignoring case).
export function resolvePlatformStatus(platforms: Platform[], platform: unknown, status: unknown) {
  const pk = String(platform ?? "").trim().toLowerCase();
  const p = platforms.find((x) => x.slug === pk || x.name.toLowerCase() === pk);
  if (!p) throw new ApiError(400, "Some fields are invalid.", { platform: `Unknown platform. Use one of: ${platforms.map((x) => x.slug).join(", ")}.` });
  if (status === null || status === "") return { platform: p, status: null };
  const sk = String(status ?? "").trim().toLowerCase();
  const st = p.statuses.find((x) => x.code === sk || x.label.toLowerCase() === sk);
  if (!st) throw new ApiError(400, "Some fields are invalid.", { status: `Not a ${p.name} status. Use one of: ${p.statuses.map((x) => x.code).join(", ")} (or null to stop tracking).` });
  return { platform: p, status: st };
}

// Every active platform for one title, tracked or not.
export async function getTitlePlatforms(titleId: string): Promise<{ platforms: TitlePlatform[]; history: PlatformEvent[] }> {
  const [platforms, rows, events] = await Promise.all([
    listPlatforms(),
    db().from("title_platforms").select("platform_id, status_id, platform_ref, platform_url, live_on, removed_on, notes, updated_at, updated_by, updated_source").eq("title_id", titleId),
    db().from("title_platform_events").select("platform_id, from_status_id, to_status_id, changed_at, changed_by, source").eq("title_id", titleId).order("changed_at", { ascending: false }).limit(100),
  ]);
  if (rows.error) dbError(rows.error);
  if (events.error) dbError(events.error);
  const statusById = new Map(platforms.flatMap((p) => p.statuses.map((s) => [s.id, s] as const)));
  const nameById = new Map(platforms.map((p) => [p.id, p.name]));
  // Statuses that were deactivated still show by label in the history.
  const missing = [...new Set((events.data ?? []).flatMap((e) => [e.from_status_id, e.to_status_id]).filter((id): id is string => !!id && !statusById.has(id)))];
  if (missing.length) {
    const r = await db().from("platform_statuses").select("id, code, label, position").in("id", missing);
    for (const s of r.data ?? []) statusById.set(s.id, s);
  }
  const byPlatform = new Map((rows.data ?? []).map((r) => [r.platform_id, r]));
  return {
    platforms: platforms.map((p) => {
      const r = byPlatform.get(p.id);
      const s = r ? statusById.get(r.status_id) : undefined;
      return {
        platform: { id: p.id, slug: p.slug, name: p.name },
        status: s ? { id: s.id, code: s.code, label: s.label } : null,
        platform_ref: r?.platform_ref ?? null, platform_url: r?.platform_url ?? null, live_on: r?.live_on ?? null, removed_on: r?.removed_on ?? null, notes: r?.notes ?? null,
        updated_at: r?.updated_at ?? null, updated_by: r?.updated_by ?? null, updated_source: (r?.updated_source as UpdateSource) ?? null,
      };
    }),
    history: (events.data ?? []).map((e) => ({
      platform: nameById.get(e.platform_id) ?? "?",
      from: e.from_status_id ? statusById.get(e.from_status_id)?.label ?? "?" : null,
      to: e.to_status_id ? statusById.get(e.to_status_id)?.label ?? "?" : null,
      changed_at: e.changed_at, changed_by: e.changed_by, source: e.source,
    })),
  };
}

export type StatusDetails = { platform_ref?: string | null; platform_url?: string | null; live_on?: string | null; removed_on?: string | null; notes?: string | null };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function checkDetails(d: StatusDetails) {
  const errors: Record<string, string> = {};
  for (const k of ["live_on", "removed_on"] as const)
    if (d[k] != null && d[k] !== "" && (!DATE.test(String(d[k])) || Number.isNaN(Date.parse(String(d[k]))))) errors[k] = "Use YYYY-MM-DD.";
  if (d.live_on && d.removed_on && d.removed_on < d.live_on) errors.removed_on = "Can't be before the live date.";
  if (d.notes && String(d.notes).length > 1000) errors.notes = "At most 1,000 characters.";
  if (d.platform_ref && String(d.platform_ref).length > 200) errors.platform_ref = "At most 200 characters.";
  if (d.platform_url && (!/^https:\/\/\S+$/.test(String(d.platform_url).trim()) || String(d.platform_url).length > 500)) errors.platform_url = "An https:// link, at most 500 characters.";
  if (Object.keys(errors).length) throw new ApiError(400, "Some fields are invalid.", errors);
}

// Sets one platform's status for many titles (status null: stop tracking, deleting the row; the history keeps it).
// Details (platform id, dates, notes) are only changed when given; an empty value clears them.
export async function setPlatformStatus(opts: {
  titleIds: string[]; platform: unknown; status: unknown; details?: StatusDetails; by: string; source: UpdateSource;
}): Promise<{ platform: string; status: string | null; updated: number }> {
  const ids = [...new Set(opts.titleIds.map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
  if (!ids.length) throw new ApiError(400, "No titles given.", { title_ids: "Send at least one Title GUID." });
  if (ids.length > 5000) throw new ApiError(400, "Too many titles.", { title_ids: "At most 5,000 per request." });
  const { platform, status } = resolvePlatformStatus(await listPlatforms(), opts.platform, opts.status);
  const details = opts.details ?? {};
  checkDetails(details);

  // Only active titles.
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const r = await db().from("titles").select("id").in("id", ids.slice(i, i + 200)).is("deleted_at", null);
    if (r.error) dbError(r.error);
    for (const x of r.data ?? []) found.add(x.id);
  }
  const missing = ids.filter((x) => !found.has(x));
  if (missing.length) throw new ApiError(400, "Some titles weren't found.", { title_ids: `No active title with id ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""}.` });

  if (!status) {
    for (let i = 0; i < ids.length; i += 200) {
      // The delete trigger logs who removed it from the row's last updater, so stamp the row first.
      const u = await db().from("title_platforms").update({ updated_by: opts.by, updated_source: opts.source }).eq("platform_id", platform.id).in("title_id", ids.slice(i, i + 200));
      if (u.error) dbError(u.error);
      const d = await db().from("title_platforms").delete().eq("platform_id", platform.id).in("title_id", ids.slice(i, i + 200));
      if (d.error) dbError(d.error);
    }
    return { platform: platform.slug, status: null, updated: ids.length };
  }

  const extra: Record<string, string | null> = {};
  for (const k of ["platform_ref", "platform_url", "live_on", "removed_on", "notes"] as const)
    if (k in details) extra[k] = details[k] === "" || details[k] == null ? null : String(details[k]).trim();
  const rows = ids.map((title_id) => ({ title_id, platform_id: platform.id, status_id: status.id, updated_by: opts.by, updated_source: opts.source, ...extra }));
  for (let i = 0; i < rows.length; i += 500) {
    const r = await db().from("title_platforms").upsert(rows.slice(i, i + 500), { onConflict: "title_id,platform_id" });
    if (r.error) dbError(r.error);
  }
  return { platform: platform.slug, status: status.code, updated: ids.length };
}

// Status counts per platform for active titles (all titles, or one series).
export async function platformCounts(seriesId?: string): Promise<{ platform_id: string; status_id: string; titles: number }[]> {
  if (!seriesId) {
    const r = await db().from("platform_status_counts").select("platform_id, status_id, titles");
    if (r.error) dbError(r.error);
    return r.data ?? [];
  }
  const r = await db().from("title_platforms").select("platform_id, status_id, titles!inner(series_id, deleted_at)").eq("titles.series_id", seriesId).is("titles.deleted_at", null);
  if (r.error) dbError(r.error);
  const counts = new Map<string, { platform_id: string; status_id: string; titles: number }>();
  for (const x of r.data ?? []) {
    const k = `${x.platform_id}:${x.status_id}`;
    const c = counts.get(k) ?? { platform_id: x.platform_id, status_id: x.status_id, titles: 0 };
    c.titles++;
    counts.set(k, c);
  }
  return [...counts.values()];
}
