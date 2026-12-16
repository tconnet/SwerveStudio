// Programming protocols: types and calculations shared by the server (lib/protocols.ts, the API) and the editor page.

export const BLOCK_TYPES = ["live", "placeholder", "episode"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
export const BLOCK_TYPE_NAMES: Record<BlockType, string> = {
  live: "Live Event",
  placeholder: "Premiere Placeholder",
  episode: "Regular Episode",
};
export const BLOCK_TYPE_HELP: Record<BlockType, string> = {
  live: "The series' live program.",
  placeholder: "The series' Premiere Placeholder program. It can air any number of times and plays whatever episode is inside it.",
  episode: "The newest episode's own program. Its length varies.",
};

export const DAYPARTS = ["overnight", "morning", "afternoon", "evening", "prime"] as const;
export type Daypart = (typeof DAYPARTS)[number];
export const DAYPART_NAMES: Record<Daypart, string> = {
  overnight: "Overnight 11p–6a", morning: "Morning 6a–12p", afternoon: "Afternoon 12–5p", evening: "Evening 5–8p", prime: "Prime 8–11p",
};

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]; // index 0 = day 1 = Monday

export const WEEK_MIN = 7 * 24 * 60;

export type ProtocolSeries = {
  id: string; key: string; name: string; position: number; series_id: string | null;
  target: number; shelf_days: number | null; ext_shelf_days: number | null; curve: number[]; dayparts: Daypart[];
  avg_length_min: number | null; episodes_per_week: number; note: string | null;
  boost_amount: number | null; boost_until: string | null; boost_note: string | null;
  live_program_id: string | null; live_length_min: number | null;
  placeholder_program_id: string | null; placeholder_length_min: number | null; placeholder_video_id: string | null;
  publishes: string | null; now_inside: string | null; now_inside_updated_at: string | null;
  review_week: string | null; last_week_actual: number | null; last_week_target: number | null; rel_perf: number | null;
  suggested_target: number | null; suggestion_why: string | null;
  updated_at: string; updated_by: string | null;
};

export type BlockProgram = { type: BlockType; series_id: string };
export type FixedBlock = {
  id: string; name: string; start_min: number; start_tolerance_min: number; days: number[]; // 1 = Monday … 7 = Sunday
  programs: BlockProgram[]; updated_at: string; updated_by: string | null;
};

export type ProtocolSettings = {
  active: boolean; fallback: string | null; spacing: string | null; operator_email: string | null;
  default_tolerance_min: number; max_change_pct: number; recompute_hours: number;
  default_shelf_days: number; default_ext_shelf_days: number | null; // used when a series leaves them blank
  dayparts: Record<Daypart, [number, number]>;
  how_it_works: string[]; hard_rules: string[]; upkeep_steps: string[]; links: { label: string; url: string }[];
};

export type Protocol = ProtocolSettings & {
  id: string; created_at: string; updated_at: string; updated_by: string | null;
  series: ProtocolSeries[]; blocks: FixedBlock[];
};

export type ProtocolChannel = { id: string; name: string; frequency_channel_id: number; slug: string | null };

// ── Times ────────────────────────────────────────────────────────────────
export const clock = (m: number) => {
  m = ((Math.round(m) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60), mm = m % 60;
  return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
export const hhmm = (m: number) => {
  m = ((Math.round(m) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
export const duration = (m: number) => {
  m = Math.round(m);
  const h = Math.floor(m / 60), x = m % 60;
  return (h ? `${h} h` : "") + (x ? `${h ? " " : ""}${x} min` : "") || "0 min";
};

// "Mon–Fri", "Every day", "Tue–Sat", "Mon, Wed"
export function dayText(days: number[]) {
  const ds = [...days].sort((a, b) => a - b);
  if (ds.length === 7) return "Every day";
  const runs: [number, number][] = [];
  for (const d of ds) {
    const last = runs[runs.length - 1];
    if (last && d === last[1] + 1) last[1] = d;
    else runs.push([d, d]);
  }
  return runs.map(([a, b]) => (a === b ? DAY_NAMES[a - 1] : b === a + 1 ? `${DAY_NAMES[a - 1]}, ${DAY_NAMES[b - 1]}` : `${DAY_NAMES[a - 1]}–${DAY_NAMES[b - 1]}`)).join(", ");
}

// ── Lengths ──────────────────────────────────────────────────────────────
export type Length = { min: number; exact: boolean; text: string };

// How long one program in a block runs. Live and placeholder programs have a fixed length (as in Frequency);
// a Regular Episode runs as long as the episode, estimated from the series' average.
export function programLength(type: BlockType, s: ProtocolSeries | undefined): Length {
  if (!s) return { min: 60, exact: false, text: "unknown series (planning with 60 min)" };
  if (type === "episode") {
    const m = Number(s.avg_length_min) || 60;
    return { min: m, exact: false, text: `each episode's own length (varies, about ${Math.round(m)} min)` };
  }
  const len = type === "live" ? s.live_length_min : s.placeholder_length_min;
  const pid = type === "live" ? s.live_program_id : s.placeholder_program_id;
  if (pid && len) return { min: len, exact: true, text: `${len} min, as program ${pid} is in Frequency` };
  return { min: 60, exact: false, text: `no ${type === "live" ? "live" : "placeholder"} program length on file (planning with 60 min)` };
}

export function blockLength(programs: BlockProgram[], byId: Map<string, ProtocolSeries>): { min: number; exact: boolean } {
  let min = 0, exact = true;
  for (const p of programs) {
    const l = programLength(p.type, byId.get(p.series_id));
    min += l.min;
    if (!l.exact) exact = false;
  }
  return { min, exact };
}

// A program the schedule task can't place without guessing (no program id on file).
export function programProblem(type: BlockType, s: ProtocolSeries | undefined): string | null {
  if (!s) return "Unknown series.";
  if (type === "live" && !s.live_program_id) return `${s.name} has no live program on file.`;
  if (type === "placeholder" && !s.placeholder_program_id) return `${s.name} has no Premiere Placeholder program on file.`;
  return null;
}

// ── Overlaps ─────────────────────────────────────────────────────────────
// Each airing of each block as [start, end) in minutes from Monday 00:00 ET; Sunday blocks that run past midnight
// wrap into Monday.
type Span = { id: string; name: string; day: number; start: number; end: number };
function spans(b: { id: string; name: string; start_min: number; days: number[] }, len: number): Span[] {
  return b.days.map((d) => ({ id: b.id, name: b.name, day: d, start: (d - 1) * 1440 + b.start_min, end: (d - 1) * 1440 + b.start_min + len }));
}
const hit = (a: Span, b: Span) => {
  for (const shift of [-WEEK_MIN, 0, WEEK_MIN]) if (a.start < b.end + shift && b.start + shift < a.end) return true;
  return false;
};

// The first other block the candidate overlaps, as a message, or null.
export function findOverlap(
  candidate: { id: string | null; name: string; start_min: number; days: number[]; programs: BlockProgram[] },
  blocks: FixedBlock[], byId: Map<string, ProtocolSeries>,
): string | null {
  const mine = spans({ ...candidate, id: candidate.id ?? "new" }, blockLength(candidate.programs, byId).min);
  for (const other of blocks) {
    if (other.id === candidate.id) continue;
    const theirs = spans(other, blockLength(other.programs, byId).min);
    for (const a of mine) for (const b of theirs)
      if (hit(a, b)) return `${DAY_NAMES[a.day - 1]}: overlaps ${other.name} (${DAY_NAMES[b.day - 1]} ${clock(other.start_min)}). Change the time or the days.`;
  }
  return null;
}

// ── Week summary ─────────────────────────────────────────────────────────
export const effectiveBoost = (s: ProtocolSeries, today: string) =>
  s.boost_amount && s.boost_until && s.boost_until >= today ? s.boost_amount : 0;

export type SeriesStats = {
  series: ProtocolSeries; fixed: number; boost: number; effective: number; flexible: number; flexibleHours: number; belowFixed: boolean;
};

export function weekSummary(p: Pick<Protocol, "series" | "blocks">, today: string) {
  const byId = new Map(p.series.map((s) => [s.id, s]));
  const byType: Record<BlockType, { airings: number; min: number; exact: boolean }> = {
    live: { airings: 0, min: 0, exact: true }, placeholder: { airings: 0, min: 0, exact: true }, episode: { airings: 0, min: 0, exact: true },
  };
  const fixedBySeries = new Map<string, number>();
  for (const b of p.blocks) for (const prog of b.programs) {
    const l = programLength(prog.type, byId.get(prog.series_id));
    const t = byType[prog.type];
    t.airings += b.days.length;
    t.min += l.min * b.days.length;
    if (!l.exact) t.exact = false;
    fixedBySeries.set(prog.series_id, (fixedBySeries.get(prog.series_id) ?? 0) + b.days.length);
  }
  const fixedMin = Math.min(WEEK_MIN, byType.live.min + byType.placeholder.min + byType.episode.min);
  const flexibleMin = WEEK_MIN - fixedMin;
  const series: SeriesStats[] = [...p.series].sort((a, b) => a.position - b.position).map((s) => {
    const fixed = fixedBySeries.get(s.id) ?? 0;
    const boost = effectiveBoost(s, today);
    const effective = s.target + boost;
    const flexible = Math.max(0, effective - fixed);
    return { series: s, fixed, boost, effective, flexible, flexibleHours: (flexible * (Number(s.avg_length_min) || 0)) / 60, belowFixed: effective < fixed };
  });
  const usedHours = series.reduce((a, r) => a + r.flexibleHours, 0);
  return {
    byType, fixedMin, flexibleMin, estimated: !byType.live.exact || !byType.placeholder.exact || !byType.episode.exact,
    series, flexibleHours: flexibleMin / 60, usedHours, spareHours: flexibleMin / 60 - usedHours,
  };
}

// A series' extended shelf life: its own, else the protocol default (when longer than its shelf life). Null = none.
export function extShelf(s: Pick<ProtocolSeries, "shelf_days" | "ext_shelf_days">, defaultExt: number | null) {
  if (s.shelf_days == null) return null;
  const e = s.ext_shelf_days ?? defaultExt;
  return e != null && e > s.shelf_days ? e : null;
}

// "≈ 4.2 flexible airings over 3 days" for one new episode, split by the curve.
export function perEpisode(r: SeriesStats, defaultExt: number | null = null) {
  const s = r.series;
  if (s.shelf_days == null) return { text: "Library: no freshness limit", sub: [] as string[] };
  if (!s.episodes_per_week) return { text: `Fixed blocks only · ${s.shelf_days}-day shelf`, sub: [] };
  const cover = Math.min(1, (s.shelf_days * s.episodes_per_week) / 7);
  const each = (r.flexible * cover) / s.episodes_per_week;
  const total = s.curve.reduce((a, b) => a + b, 0) || 1;
  const sub: string[] = [];
  if (cover < 0.999) sub.push(`Fresh ~${(cover * 7).toFixed(1)} of 7 days → ~${(r.flexible * (1 - cover)).toFixed(1)}/wk go to the fallback`);
  sub.push(s.curve.map((x, i) => (x ? `D${i + 1} ${((each * x) / total).toFixed(1)}` : null)).filter(Boolean).join(" · ") || "no curve set");
  const ext = extShelf(s, defaultExt);
  return { text: `≈ ${each.toFixed(1)} flexible airings over ${s.shelf_days} days${ext ? ` (up to ${ext} when content is thin)` : ""}`, sub };
}
