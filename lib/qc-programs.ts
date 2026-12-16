import "server-only";
import { dbError } from "./api";
import { db } from "./db";
import { listPlatforms, resolvePlatformStatus } from "./platforms";

// Titles whose Frequency program was created and still needs an operator's QC (Frequency status "Program created").
export type QcProgram = {
  id: string; title: string; series: string | null; season: number | null; episode: number | null;
  licensor: string | null; duration_minutes: number | null; release_date: string | null;
  program_id: string | null; program_url: string | null; ad_breaks: string[]; created_at: string; created_by: string | null;
};

async function programCreatedStatus() {
  const { platform, status } = resolvePlatformStatus(await listPlatforms(), "frequency", "program_created");
  return { platformId: platform.id, statusId: status!.id };
}

export async function countQcPrograms(): Promise<number> {
  const { platformId, statusId } = await programCreatedStatus();
  const r = await db().from("title_platforms").select("title_id", { head: true, count: "exact" }).eq("platform_id", platformId).eq("status_id", statusId);
  if (r.error) dbError(r.error);
  return r.count ?? 0;
}

// Newest release first (titles without a release date last).
export async function listQcPrograms(): Promise<QcProgram[]> {
  const { platformId, statusId } = await programCreatedStatus();
  const tp = await db().from("title_platforms").select("title_id, platform_ref, platform_url, updated_at, updated_by")
    .eq("platform_id", platformId).eq("status_id", statusId).order("updated_at", { ascending: true }).limit(1000);
  if (tp.error) dbError(tp.error);
  const ids = tp.data.map((x) => x.title_id);
  if (!ids.length) return [];
  const t = await db().from("titles").select("id, title, series_id, season_number, episode_number, licensor_id, duration_minutes, release_date, ad_break_frames")
    .in("id", ids).is("deleted_at", null);
  if (t.error) dbError(t.error);
  // titles.series_id / licensor_id are looked up separately (series_id has no foreign key).
  const seriesIds = [...new Set(t.data.map((x) => x.series_id).filter((x): x is string => !!x))];
  const licensorIds = [...new Set(t.data.map((x) => x.licensor_id).filter((x): x is string => !!x))];
  const [s, l] = await Promise.all([
    seriesIds.length ? db().from("series").select("id, name").in("id", seriesIds) : Promise.resolve({ data: [], error: null }),
    licensorIds.length ? db().from("licensors").select("id, name").in("id", licensorIds) : Promise.resolve({ data: [], error: null }),
  ]);
  if (s.error) dbError(s.error);
  if (l.error) dbError(l.error);
  const seriesName = new Map((s.data ?? []).map((x) => [x.id, x.name]));
  const licensorName = new Map((l.data ?? []).map((x) => [x.id, x.name]));
  const byId = new Map(t.data.map((x) => [x.id, x]));
  const out = tp.data.flatMap((p) => {
    const x = byId.get(p.title_id);
    if (!x) return [];
    return [{
      id: x.id, title: x.title, series: x.series_id ? seriesName.get(x.series_id) ?? null : null,
      season: x.season_number, episode: x.episode_number, licensor: x.licensor_id ? licensorName.get(x.licensor_id) ?? null : null,
      duration_minutes: x.duration_minutes, release_date: x.release_date,
      program_id: p.platform_ref, program_url: p.platform_url, ad_breaks: (x.ad_break_frames as string[] | null) ?? [],
      created_at: p.updated_at, created_by: p.updated_by,
    }];
  });
  return out.sort((a, b) => (b.release_date ?? "").localeCompare(a.release_date ?? "") || b.created_at.localeCompare(a.created_at));
}
