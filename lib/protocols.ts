import "server-only";
import { ApiError, dbError, throwIfErrors, validate, validateUpdate, type Spec } from "./api";
import { db } from "./db";
import {
  BLOCK_TYPES, DAYPARTS, WEEKDAYS, blockLength, extShelf, findOverlap, hhmm, programLength, programProblem, weekSummary,
  type BlockProgram, type FixedBlock, type Protocol, type ProtocolChannel, type ProtocolSeries,
} from "./protocol-shared";
import { CHANNELS, etDate } from "./schedule-time";

// Programming protocols (supabase/migrations/20261214120000_programming_protocols.sql): read, validate, save.
// Used by the editor page (app/actions/protocols.ts) and the API (/api/schedule/protocols).

const PROTOCOL_COLS =
  "id, channel_id, active, fallback, spacing, operator_email, default_tolerance_min, max_change_pct, recompute_hours, default_shelf_days, default_ext_shelf_days, dayparts, how_it_works, hard_rules, upkeep_steps, links, created_at, updated_at, updated_by";

const slugOf = (frequencyId: number) => Object.values(CHANNELS).find((c) => c.frequencyId === frequencyId)?.slug ?? null;

// A channel by its Schedule slug (don-lemon), its Frequency channel id (1741) or its Studio id.
export async function findChannel(ref: string): Promise<ProtocolChannel | null> {
  const r = ref.trim().toLowerCase();
  const bySlug = (CHANNELS as Record<string, { frequencyId: number }>)[r]?.frequencyId;
  let q = db().from("channels").select("id, name, frequency_channel_id");
  if (bySlug) q = q.eq("frequency_channel_id", bySlug);
  else if (/^\d+$/.test(r)) q = q.eq("frequency_channel_id", Number(r));
  else if (/^[0-9a-f-]{36}$/.test(r)) q = q.eq("id", r);
  else return null;
  const { data, error } = await q.maybeSingle();
  if (error) dbError(error);
  return data && { ...data, slug: slugOf(data.frequency_channel_id) };
}

async function requireChannel(ref: string) {
  const c = await findChannel(ref);
  if (!c) throw new ApiError(404, `No channel "${ref}". Use the Schedule name (e.g. don-lemon) or the Frequency channel id (e.g. 1741).`);
  return c;
}

export async function getProtocol(channelRef: string): Promise<{ channel: ProtocolChannel; protocol: Protocol | null }> {
  const channel = await requireChannel(channelRef);
  const p = await db().from("programming_protocols").select(PROTOCOL_COLS).eq("channel_id", channel.id).maybeSingle();
  if (p.error) dbError(p.error);
  if (!p.data) return { channel, protocol: null };
  const [s, b, bp] = await Promise.all([
    db().from("protocol_series").select("*").eq("protocol_id", p.data.id).order("position").order("name"),
    db().from("protocol_fixed_blocks").select("id, name, start_min, start_tolerance_min, days, updated_at, updated_by").eq("protocol_id", p.data.id).order("start_min"),
    db().from("protocol_fixed_block_programs").select("block_id, position, type, series_id").eq("protocol_id", p.data.id).order("position"),
  ]);
  for (const r of [s, b, bp]) if (r.error) dbError(r.error);
  const series = (s.data ?? []).map((x) => ({ ...x, avg_length_min: x.avg_length_min == null ? null : Number(x.avg_length_min), episodes_per_week: Number(x.episodes_per_week), rel_perf: x.rel_perf == null ? null : Number(x.rel_perf) })) as ProtocolSeries[];
  const blocks = (b.data ?? []).map((x) => ({
    ...x, days: [...x.days].sort((m: number, n: number) => m - n),
    programs: (bp.data ?? []).filter((y) => y.block_id === x.id).map((y) => ({ type: y.type, series_id: y.series_id })),
  })) as FixedBlock[];
  return { channel, protocol: { ...(p.data as Omit<Protocol, "series" | "blocks">), series, blocks } };
}

async function requireProtocol(channelRef: string) {
  const r = await getProtocol(channelRef);
  if (!r.protocol) throw new ApiError(404, `${r.channel.name} has no programming protocol yet.`);
  return { channel: r.channel, protocol: r.protocol };
}

export async function createProtocol(channelRef: string, by: string) {
  const channel = await requireChannel(channelRef);
  const { error } = await db().from("programming_protocols").insert({ channel_id: channel.id, updated_by: by });
  if (error) {
    if (error.code === "23505") throw new ApiError(409, `${channel.name} already has a programming protocol.`);
    dbError(error);
  }
  return channel;
}

// ── Settings ─────────────────────────────────────────────────────────────
const SETTINGS: Spec = {
  active: { type: "bool" },
  fallback: { type: "text", max: 500 },
  spacing: { type: "text", max: 1000 },
  operator_email: { type: "text", max: 200, pattern: [/^[^@\s]+@[^@\s]+\.[^@\s]+$/, "an email address"] },
  default_tolerance_min: { type: "int", min: 0 },
  max_change_pct: { type: "int", min: 0 },
  recompute_hours: { type: "int", min: 1 },
  default_shelf_days: { type: "int", min: 1 },
  default_ext_shelf_days: { type: "int", min: 1 },
};
const LISTS = ["how_it_works", "hard_rules", "upkeep_steps"] as const;

function textItems(v: unknown, field: string, errors: Record<string, string>): string[] | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return [];
  const items = typeof v === "string" ? v.split("\n") : Array.isArray(v) ? v : null;
  if (!items || items.some((x) => typeof x !== "string")) { errors[field] = "Must be a list of text (array, or one item per line)."; return undefined; }
  return (items as string[]).map((x) => x.trim()).filter(Boolean);
}

export async function updateSettings(channelRef: string, body: Record<string, unknown>, by: string) {
  const { protocol } = await requireProtocol(channelRef);
  const { values, errors } = validateUpdate(body, SETTINGS, [...LISTS, "links"]);
  for (const k of LISTS) { const v = textItems(body[k], k, errors); if (v) values[k] = v; }
  if (values.default_tolerance_min != null && (values.default_tolerance_min as number) > 60) errors.default_tolerance_min = "At most 60 minutes.";
  if (values.max_change_pct != null && (values.max_change_pct as number) > 100) errors.max_change_pct = "At most 100.";
  if (values.recompute_hours != null && (values.recompute_hours as number) > 336) errors.recompute_hours = "At most 336 hours.";
  for (const k of ["default_shelf_days", "default_ext_shelf_days"] as const)
    if (values[k] != null && (values[k] as number) > 60) errors[k] = "At most 60 days.";
  if ("default_shelf_days" in values && values.default_shelf_days == null) errors.default_shelf_days = "Required (the standard is 3).";
  const shelf = (values.default_shelf_days ?? protocol.default_shelf_days) as number;
  const ext = ("default_ext_shelf_days" in values ? values.default_ext_shelf_days : protocol.default_ext_shelf_days) as number | null;
  if (ext != null && ext <= shelf) errors.default_ext_shelf_days = `Must be longer than the default shelf life (${shelf} days).`;
  if ("links" in body) {
    const l = body.links;
    if (!Array.isArray(l) || l.some((x) => !x || typeof x.label !== "string" || typeof x.url !== "string" || !/^https?:\/\//.test(x.url)))
      errors.links = "Must be a list of {label, url} with http(s) URLs.";
    else values.links = l.map((x) => ({ label: String(x.label).trim(), url: String(x.url).trim() })).filter((x) => x.label);
  }
  throwIfErrors(errors);
  if (!Object.keys(values).length) throw new ApiError(400, "Nothing to change.");
  const { error } = await db().from("programming_protocols").update({ ...values, updated_by: by }).eq("id", protocol.id);
  if (error) dbError(error);
}

// Marks the protocol as changed (any series or block edit), so its updated_at says when it last changed.
async function touch(protocolId: string, by: string) {
  const { error } = await db().from("programming_protocols").update({ updated_by: by }).eq("id", protocolId);
  if (error) dbError(error);
}

// ── Series ───────────────────────────────────────────────────────────────
const SERIES: Spec = {
  key: { type: "text", required: true, max: 60, pattern: [/^[a-z0-9-]+$/, "lower-case letters, digits and dashes (e.g. hot-topics)"] },
  name: { type: "text", required: true, max: 200 },
  series_id: { type: "uuid" },
  target: { type: "int", min: 0 },
  shelf_days: { type: "int", min: 1 },
  ext_shelf_days: { type: "int", min: 1 },
  avg_length_min: { type: "number", min: 1 },
  episodes_per_week: { type: "number", min: 0 },
  note: { type: "text", max: 1000 },
  dayparts: { type: "textList", pattern: [new RegExp(`^(${DAYPARTS.join("|")})$`), `one of ${DAYPARTS.join(", ")}`], clearAs: "emptyList" },
  boost_amount: { type: "int" },
  boost_until: { type: "date" },
  boost_note: { type: "text", max: 500 },
  live_program_id: { type: "text", max: 40 },
  live_length_min: { type: "int", min: 1 },
  placeholder_program_id: { type: "text", max: 40 },
  placeholder_length_min: { type: "int", min: 1 },
  placeholder_video_id: { type: "text", max: 60 },
  publishes: { type: "text", max: 300 },
  now_inside: { type: "text", max: 500 },
  review_week: { type: "text", max: 40 },
  last_week_actual: { type: "int", min: 0 },
  last_week_target: { type: "int", min: 0 },
  rel_perf: { type: "number" },
  suggested_target: { type: "int", min: 0 },
  suggestion_why: { type: "text", max: 1000 },
};
export const SERIES_FIELDS = Object.keys(SERIES).concat("curve");

function curveOf(v: unknown, errors: Record<string, string>): number[] | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return [];
  const items = typeof v === "string" ? v.split(/[,\s]+/).filter(Boolean).map(Number) : Array.isArray(v) ? v.map(Number) : null;
  if (!items || items.some((x) => !Number.isFinite(x) || x < 0)) { errors.curve = "Must be numbers of 0 or more (array or comma-separated), one per day of age."; return undefined; }
  return items.map((x) => Math.round(x));
}

// Rules that involve more than one field, checked on the series as it would be saved.
function seriesRules(s: Partial<ProtocolSeries>, errors: Record<string, string>) {
  if (s.shelf_days != null && s.shelf_days > 60) errors.shelf_days = "At most 60 days.";
  if (s.ext_shelf_days != null && (s.shelf_days == null || s.ext_shelf_days <= s.shelf_days))
    errors.ext_shelf_days = s.shelf_days == null ? "A series with no shelf limit can't have an extended shelf life." : `Must be longer than the shelf life (${s.shelf_days} days).`;
  if (s.ext_shelf_days != null && s.ext_shelf_days > 60) errors.ext_shelf_days = "At most 60 days.";
  const need = s.shelf_days == null ? 0 : Math.max(s.shelf_days, s.ext_shelf_days ?? 0);
  if (errors.curve) { /* already reported (not numbers) */ }
  else if (s.curve?.length && s.shelf_days == null) errors.curve = "A series with no shelf limit has no curve; leave it empty.";
  else if (s.curve?.length && s.curve.length !== need) errors.curve = `Give one value per day of age: ${need} (the ${s.ext_shelf_days ? "extended " : ""}shelf life).`;
  if ((s.boost_amount == null) !== (s.boost_until == null)) errors.boost_amount = "A boost needs both the extra airings and the end date.";
  if (s.boost_amount === 0) errors.boost_amount = "Use a number other than 0, or remove the boost.";
}

const nowInsideStamp = (values: Record<string, unknown>) => ("now_inside" in values ? { now_inside_updated_at: values.now_inside ? new Date().toISOString() : null } : {});

export async function addSeries(channelRef: string, body: Record<string, unknown>, by: string) {
  const { protocol } = await requireProtocol(channelRef);
  const { values, errors } = validate(body, SERIES, ["curve"]);
  const curve = curveOf(body.curve, errors);
  if (curve) values.curve = curve;
  seriesRules(values as Partial<ProtocolSeries>, errors);
  if (protocol.series.some((s) => s.key === values.key)) errors.key = "Another series in this protocol has this key.";
  throwIfErrors(errors);
  const position = Math.max(0, ...protocol.series.map((s) => s.position)) + 1;
  const { data, error } = await db().from("protocol_series")
    .insert({ ...values, ...nowInsideStamp(values), protocol_id: protocol.id, position, updated_by: by }).select("*").single();
  if (error) dbError(error);
  await touch(protocol.id, by);
  return data as ProtocolSeries;
}

// seriesRef: the series' key (hot-topics) or id.
export async function updateSeries(channelRef: string, seriesRef: string, body: Record<string, unknown>, by: string) {
  const { protocol } = await requireProtocol(channelRef);
  const current = protocol.series.find((s) => s.key === seriesRef || s.id === seriesRef);
  if (!current) throw new ApiError(404, `No series "${seriesRef}" in this protocol.`);
  const { values, errors } = validateUpdate(body, SERIES, ["curve"]);
  const curve = curveOf(body.curve, errors);
  if (curve) values.curve = curve;
  if ("key" in values && protocol.series.some((s) => s.key === values.key && s.id !== current.id)) errors.key = "Another series in this protocol has this key.";
  // Changing the shelf life without a curve resizes the curve: extra days get 60% of the last day's value.
  const next = { ...current, ...values } as ProtocolSeries;
  if (!("curve" in body) && ("shelf_days" in values || "ext_shelf_days" in values)) {
    if (next.shelf_days == null) { next.ext_shelf_days = null; next.curve = []; values.ext_shelf_days = null; }
    else {
      if (next.ext_shelf_days != null && next.ext_shelf_days <= next.shelf_days && !("ext_shelf_days" in values)) { next.ext_shelf_days = null; values.ext_shelf_days = null; }
      const need = Math.max(next.shelf_days, next.ext_shelf_days ?? 0);
      const old = current.curve;
      next.curve = Array.from({ length: need }, (_, d) => old[d] ?? Math.max(5, Math.round((old[old.length - 1] ?? 10) * 0.6)));
    }
    values.curve = next.curve;
  }
  seriesRules(next, errors);
  throwIfErrors(errors);
  if (!Object.keys(values).length) throw new ApiError(400, "Nothing to change.");
  const { data, error } = await db().from("protocol_series").update({ ...values, ...nowInsideStamp(values), updated_by: by }).eq("id", current.id).select("*").single();
  if (error) dbError(error);
  await touch(protocol.id, by);
  return data as ProtocolSeries;
}

export async function deleteSeries(channelRef: string, seriesRef: string, by: string) {
  const { protocol } = await requireProtocol(channelRef);
  const s = protocol.series.find((x) => x.key === seriesRef || x.id === seriesRef);
  if (!s) throw new ApiError(404, `No series "${seriesRef}" in this protocol.`);
  const used = protocol.blocks.filter((b) => b.programs.some((p) => p.series_id === s.id));
  if (used.length) throw new ApiError(409, `${s.name} is in ${used.length} fixed block${used.length === 1 ? "" : "s"} (${used.map((b) => b.name).join(", ")}). Remove it from them first.`);
  const { error } = await db().from("protocol_series").delete().eq("id", s.id);
  if (error) dbError(error);
  await touch(protocol.id, by);
}

// ids: every series id of the protocol, in the new order.
export async function reorderSeries(channelRef: string, ids: string[], by: string) {
  const { protocol } = await requireProtocol(channelRef);
  const known = new Set(protocol.series.map((s) => s.id));
  if (ids.length !== known.size || ids.some((id) => !known.has(id))) throw new ApiError(400, "The list must have every series of this protocol once.");
  const changes = ids.map((id, i) => ({ id, position: i + 1 })).filter((c) => protocol.series.find((s) => s.id === c.id)!.position !== c.position);
  for (const c of changes) {
    const { error } = await db().from("protocol_series").update({ position: c.position }).eq("id", c.id);
    if (error) dbError(error);
  }
  if (changes.length) await touch(protocol.id, by);
}

// ── Fixed blocks ─────────────────────────────────────────────────────────
// body: { name, start ("HH:MM") or start_min, start_tolerance_min, days ([1..7] or ["mon", ...]), programs: [{type, series}] }
// series = the series' key or id.
export async function saveBlock(channelRef: string, blockId: string | null, body: Record<string, unknown>, by: string) {
  const { protocol } = await requireProtocol(channelRef);
  const errors: Record<string, string> = {};
  const current = blockId ? protocol.blocks.find((b) => b.id === blockId) : null;
  if (blockId && !current) throw new ApiError(404, "No fixed block with this id in this protocol.");

  const unknown = Object.keys(body).filter((k) => !["name", "start", "start_min", "start_tolerance_min", "days", "programs"].includes(k));
  for (const k of unknown) errors[k] = "Unknown field.";

  let start = current?.start_min;
  if (typeof body.start === "string") {
    const m = body.start.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    if (m) start = Number(m[1]) * 60 + Number(m[2]); else errors.start = "Must be a time as HH:MM (24-hour, ET).";
  } else if (body.start_min !== undefined) {
    const n = Number(body.start_min);
    if (Number.isInteger(n) && n >= 0 && n < 1440) start = n; else errors.start_min = "Must be minutes after midnight ET (0–1439).";
  }
  if (start === undefined && !errors.start && !errors.start_min) errors.start = "Required.";

  let tol = current?.start_tolerance_min ?? protocol.default_tolerance_min;
  if (body.start_tolerance_min !== undefined && body.start_tolerance_min !== "") {
    const n = Number(body.start_tolerance_min);
    if (Number.isInteger(n) && n >= 0 && n <= 60) tol = n; else errors.start_tolerance_min = "Must be a whole number of minutes, 0–60.";
  }

  let days = current?.days;
  if (body.days !== undefined) {
    const raw = Array.isArray(body.days) ? body.days : typeof body.days === "string" ? body.days.split(",") : [];
    const ds = raw.map((d) => (typeof d === "number" ? d : WEEKDAYS.indexOf(String(d).trim().toLowerCase().slice(0, 3) as never) + 1));
    if (!ds.length || ds.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) errors.days = "Must be weekdays: numbers 1 (Monday) to 7 (Sunday), or mon … sun.";
    else days = [...new Set(ds)].sort((a, b) => a - b);
  }
  if (!days?.length && !errors.days) errors.days = "Pick at least one day.";

  let programs: BlockProgram[] | undefined = current?.programs;
  if (body.programs !== undefined) {
    if (!Array.isArray(body.programs) || !body.programs.length) errors.programs = "Give at least one program: [{type, series}].";
    else {
      const out: BlockProgram[] = [];
      body.programs.forEach((p, i) => {
        const type = p?.type, ref = p?.series ?? p?.series_key ?? p?.series_id;
        if (!BLOCK_TYPES.includes(type)) { errors[`programs[${i}].type`] = `Must be one of: ${BLOCK_TYPES.join(", ")}.`; return; }
        const s = protocol.series.find((x) => x.key === ref || x.id === ref);
        if (!s) { errors[`programs[${i}].series`] = `No series "${ref ?? ""}" in this protocol.`; return; }
        out.push({ type, series_id: s.id });
      });
      programs = out;
    }
  }
  if (!programs?.length && !errors.programs) errors.programs = "Give at least one program.";

  const byId = new Map(protocol.series.map((s) => [s.id, s]));
  let name = current?.name ?? "";
  if (body.name !== undefined) name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name && programs?.length) name = programs.length > 1 ? programs.map((p) => byId.get(p.series_id)?.name).join(" + ") : `${byId.get(programs[0].series_id)?.name} – ${{ live: "Live", placeholder: "Premiere Placeholder", episode: "Newest Episode" }[programs[0].type]}`;
  if (name.length > 200) errors.name = "At most 200 characters.";
  throwIfErrors(errors);

  const overlap = findOverlap({ id: blockId, name, start_min: start!, days: days!, programs: programs! }, protocol.blocks, byId);
  if (overlap) throw new ApiError(409, overlap);

  const { data, error } = await db().rpc("save_protocol_block", {
    p_protocol_id: protocol.id, p_block_id: blockId, p_name: name, p_start_min: start, p_tolerance_min: tol,
    p_days: days, p_programs: programs, p_by: by,
  });
  if (error) dbError(error);
  await touch(protocol.id, by);
  return { id: data as string, name };
}

export async function deleteBlock(channelRef: string, blockId: string, by: string) {
  const { protocol } = await requireProtocol(channelRef);
  const b = protocol.blocks.find((x) => x.id === blockId);
  if (!b) throw new ApiError(404, "No fixed block with this id in this protocol.");
  const { error } = await db().from("protocol_fixed_blocks").delete().eq("id", b.id);
  if (error) dbError(error);
  await touch(protocol.id, by);
  return b;
}

// ── Download ─────────────────────────────────────────────────────────────
// The protocol as the nightly schedule task reads it: settings, series (by key) and fixed blocks with their programs
// resolved to Frequency program ids and lengths, plus each day's fixed blocks in order.
export function protocolDocument(channel: ProtocolChannel, p: Protocol) {
  const today = etDate(new Date());
  const byId = new Map(p.series.map((s) => [s.id, s]));
  const sum = weekSummary(p, today);
  const stats = new Map(sum.series.map((r) => [r.series.id, r]));
  const blocks = p.blocks.map((b) => {
    const len = blockLength(b.programs, byId);
    let at = b.start_min;
    const programs = b.programs.map((prog, i) => {
      const s = byId.get(prog.series_id)!;
      const l = programLength(prog.type, s);
      const item = {
        position: i + 1, type: prog.type, series: s.key, series_name: s.name,
        program_id: prog.type === "live" ? s.live_program_id : prog.type === "placeholder" ? s.placeholder_program_id : null,
        planned_start: hhmm(at), length_min: Math.round(l.min * 10) / 10, length_exact: l.exact, problem: programProblem(prog.type, s),
      };
      at += l.min;
      return item;
    });
    return {
      id: b.id, name: b.name, days: b.days.map((d) => WEEKDAYS[d - 1]), start: hhmm(b.start_min), start_min: b.start_min,
      start_tolerance_min: b.start_tolerance_min, end: hhmm(b.start_min + len.min), crosses_midnight: b.start_min + len.min > 1440,
      length_min: Math.round(len.min * 10) / 10, length_exact: len.exact, programs,
    };
  });
  const byDay = Object.fromEntries(WEEKDAYS.map((d) => [d, blocks.filter((b) => b.days.includes(d)).map((b) => ({ start: b.start, end: b.end, name: b.name, id: b.id }))
    .sort((x, y) => x.start.localeCompare(y.start))]));
  return {
    channel: { name: channel.name, frequency_channel_id: channel.frequency_channel_id, schedule_slug: channel.slug },
    updated_at: p.updated_at, updated_by: p.updated_by, as_of: new Date().toISOString(),
    timezone: "America/New_York", week: "Monday 00:00 to Sunday 24:00 ET",
    settings: {
      active: p.active, fallback: p.fallback, spacing: p.spacing, operator_email: p.operator_email,
      default_tolerance_min: p.default_tolerance_min, max_change_pct: p.max_change_pct, recompute_hours: p.recompute_hours,
      default_shelf_days: p.default_shelf_days, default_ext_shelf_days: p.default_ext_shelf_days, dayparts: p.dayparts, links: p.links,
    },
    hard_rules: p.hard_rules, how_it_works: p.how_it_works, upkeep_steps: p.upkeep_steps,
    week_summary: {
      fixed_hours: Math.round(sum.fixedMin / 6) / 10, flexible_hours: Math.round(sum.flexibleMin / 6) / 10,
      series_flexible_hours: Math.round(sum.usedHours * 10) / 10, estimated: sum.estimated,
    },
    series: p.series.map((s) => {
      const r = stats.get(s.id)!;
      return {
        key: s.key, name: s.name, position: s.position, titles_tracker_series_id: s.series_id,
        target: s.target, boost: s.boost_amount ? { amount: s.boost_amount, until: s.boost_until, note: s.boost_note, active: r.boost !== 0 } : null,
        effective_target: r.effective, fixed_airings: r.fixed, flexible_airings: r.flexible,
        shelf_days: s.shelf_days, ext_shelf_days: s.ext_shelf_days, curve: s.curve, dayparts: s.dayparts,
        // What the scheduler uses: the series' own values, else the protocol defaults (null shelf = library, no limit).
        effective_shelf_days: s.shelf_days, effective_ext_shelf_days: extShelf(s, p.default_ext_shelf_days),
        avg_length_min: s.avg_length_min, episodes_per_week: s.episodes_per_week, note: s.note,
        live_program: s.live_program_id ? { program_id: s.live_program_id, length_min: s.live_length_min } : null,
        placeholder: s.placeholder_program_id || s.now_inside ? {
          program_id: s.placeholder_program_id, length_min: s.placeholder_length_min, video_id: s.placeholder_video_id,
          now_inside: s.now_inside, now_inside_updated_at: s.now_inside_updated_at,
        } : null,
        publishes: s.publishes,
        review: { week: s.review_week, actual: s.last_week_actual, target: s.last_week_target, rel_perf: s.rel_perf, suggested_target: s.suggested_target, why: s.suggestion_why },
      };
    }),
    fixed_blocks: blocks,
    fixed_blocks_by_day: byDay,
  };
}
