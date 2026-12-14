// PROTOTYPE ONLY: ingest ledger -> prototype_pipeline_state (Studio) mirror, and the combined view.
// Disposable. The contract it must meet is in eval.test.mjs. This file is the only one the
// autoresearch loop edits (see program.md).

import { createClient } from "@supabase/supabase-js";

const TABLE = "prototype_pipeline_state";
const STUDIO_TIMEOUT_MS = 5000;
// Aborted on SIGTERM/SIGINT so a request in flight to a silent host does not delay shutdown.
const shutdown = new AbortController();

function studio() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY are required");
  // Every Studio request is bounded: a host that accepts the connection and never answers must not
  // hang a pass forever (undici's own default is 5 minutes), nor hold up a clean exit.
  const bounded = (input, init) =>
    fetch(input, { ...init, signal: AbortSignal.any([AbortSignal.timeout(STUDIO_TIMEOUT_MS), shutdown.signal]) });
  return createClient(url, key, { auth: { persistSession: false }, global: { fetch: bounded } });
}

// Studio side: the combined view served at GET /api/pipeline-prototype and /pipeline-prototype.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CHUNK = 200; // PostgREST puts .in() lists in the URL; 1,700 ids in one request is too long.
async function inChunks(values, fn) {
  const out = [];
  for (let k = 0; k < values.length; k += CHUNK) out.push(...(await fn(values.slice(k, k + CHUNK))));
  return out;
}

// Why a row is not (fully) in Studio. Empty means Studio holds the title and its licensor.
function reasonsFor(row, studioTitle, licensorResolved) {
  const p = row.payload ?? {};
  const out = [];
  if (!studioTitle) {
    if (!UUID.test(row.title_id ?? "")) out.push("GUID has a re-ingest suffix (Studio ids are UUIDs)");
    else if (p.source === "tracker") out.push(p.updated_in_mt ? "in the Master Tracker, not imported into Studio" : "not in the Master Tracker yet");
    else out.push("no Studio title");
  } else if (!licensorResolved) {
    out.push("licensor not in Studio (missing from the Licensors tab)");
  }
  if (p.cue_points_ms > 0) out.push(`${p.cue_points_ms} ad breaks in ms; Studio wants HH:MM:SS;FF (Q3)`);
  return out;
}

export async function readView() {
  const db = studio();
  const data = [];
  for (let from = 0; ; from += 1000) { // PostgREST returns at most 1,000 rows per request
    const page = await db.from(TABLE).select("title_id, payload, updated_at").order("title_id").range(from, from + 999);
    if (page.error) throw new Error(`${TABLE}: ${page.error.message}`);
    data.push(...page.data);
    if (page.data.length < 1000) break;
  }

  // Studio titles, only for GUIDs Studio can hold (a suffixed forced-ingest GUID is not a uuid).
  const ids = [...new Set(data.map((r) => String(r.title_id ?? "").toLowerCase()).filter((id) => UUID.test(id)))];
  const titles = new Map();
  for (const row of await inChunks(ids, async (chunk) => {
    const t = await db.from("titles").select("id, title, type, season_number, episode_number, series_id, licensor_id")
      .in("id", chunk).is("deleted_at", null);
    if (t.error) throw new Error(`titles: ${t.error.message}`);
    return t.data;
  })) titles.set(row.id.toLowerCase(), row);

  // Licensors: by exact name when the source carries one (ledger rows), otherwise Studio's own link
  // on the title (tracker items carry no licensor). Anything not found stays visible, unresolved.
  const names = [...new Set(data.map((r) => r.payload?.licensor).filter(Boolean))];
  const licIds = [...new Set([...titles.values()].map((t) => t.licensor_id).filter(Boolean))];
  const byName = new Map(), byId = new Map();
  for (const row of await inChunks(names, async (chunk) => {
    const l = await db.from("licensors").select("id, name").in("name", chunk).is("deleted_at", null);
    if (l.error) throw new Error(`licensors: ${l.error.message}`);
    return l.data;
  })) byName.set(row.name, row);
  for (const row of await inChunks(licIds, async (chunk) => {
    const l = await db.from("licensors").select("id, name").in("id", chunk).is("deleted_at", null);
    if (l.error) throw new Error(`licensors: ${l.error.message}`);
    return l.data;
  })) byId.set(row.id, row);

  return data.map((r) => {
    const studioTitle = titles.get(String(r.title_id).toLowerCase()) ?? null;
    const sourceName = r.payload?.licensor ?? "";
    const lic = sourceName ? byName.get(sourceName) : (studioTitle?.licensor_id ? byId.get(studioTitle.licensor_id) : undefined);
    const licensor = { name: sourceName || lic?.name || "", resolved: !!lic, id: lic?.id ?? null };
    return {
      title_id: r.title_id,
      stage: r.payload?.stage ?? null,
      studio: studioTitle,
      licensor,
      reasons: reasonsFor(r, studioTitle, licensor.resolved),
      pipeline: r.payload,
      updated_at: r.updated_at,
    };
  });
}

// Mini side: read the ledger (read-only) into one snapshot per title GUID.
async function readLedger(path) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare(`
      SELECT r.title_guid, w.video_id, w.title, w.licensor, w.content_type, w.state AS item_state,
             e.stage, e.state AS stage_state, e.event_id, e.occurred_at_utc
      FROM work_items w
      JOIN episode_identity_reservations r ON r.video_id = w.video_id
      LEFT JOIN stage_events e ON e.event_id = (SELECT max(event_id) FROM stage_events s WHERE s.video_id = w.video_id)
    `).all();
  } finally {
    db.close();
  }
}

// Mini side, live data: the Ingest Tracker's own API (read-only GET). On the mini this is localhost;
// from elsewhere use an SSH tunnel to its localhost port, or set TRACKER_TOKEN for network access.
async function readTracker(baseUrl) {
  const headers = process.env.TRACKER_TOKEN ? { Authorization: `Bearer ${process.env.TRACKER_TOKEN}` } : {};
  const res = await fetch(new URL("/api/ingests", baseUrl), { headers, signal: AbortSignal.any([AbortSignal.timeout(20_000), shutdown.signal]) });
  if (!res.ok) throw new Error(`tracker /api/ingests: HTTP ${res.status}`);
  const items = await res.json();
  if (!Array.isArray(items)) throw new Error("tracker /api/ingests did not return a list");
  return items.filter((i) => i && i.guid).map((i) => ({
    title_id: String(i.guid).toLowerCase(),
    payload: {
      source: "tracker", ingest_id: i.id, channel: i.channelId ?? null, title: i.title ?? null, series: i.series ?? null,
      season: i.season ?? null, episode: i.episode ?? null, stage: i.status ?? null, status: i.status ?? null,
      assignee: i.assignee ?? null, priority: i.priority ?? null, program_created: !!i.programCreated,
      frequency_video: !!i.frequencyVideoId, updated_in_mt: i.updatedInMT === true || i.updatedInMT === "Yes",
      watch: i.ingestWatch?.state ?? "ok", rating: i.rating ?? null,
      description_chars: String(i.description ?? "").length,
      cue_points_ms: Array.isArray(i.cuepoints) ? i.cuepoints.length : 0,
      pub_date: i.pubDate ?? null, first_seen_at: i.firstSeenAt ?? null,
    },
  }));
}

async function upsertRows(rows) {
  // One upsert per chunk on the unique index prototype_pipeline_state_title_id_key. Rows are sorted so
  // two writers lock rows in the same order and cannot deadlock.
  rows.sort((a, b) => (a.title_id < b.title_id ? -1 : a.title_id > b.title_id ? 1 : 0));
  for (let k = 0; k < rows.length; k += 500) {
    const { error } = await studio().from(TABLE).upsert(rows.slice(k, k + 500), { onConflict: "title_id" });
    if (error) throw new Error(`${TABLE} upsert: ${error.message}`);
  }
  return rows.length;
}

async function syncPass(source) {
  if (source.tracker) return upsertRows(await readTracker(source.tracker));
  const ledgerPath = source.ledger;
  const items = await readLedger(ledgerPath);
  const rows = items.map((i) => ({
    title_id: i.title_guid,
    payload: {
      video_id: i.video_id, title: i.title, licensor: i.licensor, content_type: i.content_type,
      item_state: i.item_state, stage: i.stage, stage_state: i.stage_state,
      event_id: i.event_id, occurred_at_utc: i.occurred_at_utc,
    },
  }));
  if (!rows.length) return 0;
  return upsertRows(rows);
}

// Mini side: CLI entry point.
async function main(argv) {
  const [command, ...rest] = argv;
  const arg = (flag) => (rest.includes(flag) ? rest[rest.indexOf(flag) + 1] : undefined);
  const source = { ledger: arg("--ledger"), tracker: arg("--tracker") };
  if (command !== "sync" || !!source.ledger === !!source.tracker) {
    console.error("usage: prototype.mjs sync (--ledger <path> | --tracker <url>) [--once]");
    return 2;
  }
  if (rest.includes("--once")) {
    const n = await syncPass(source);
    console.log(`sync: ${n} rows`);
    return 0;
  }
  // Loop: a failed pass (Studio down, network out) is logged and retried next interval. The ledger
  // is opened read-only and closed before any network call, so ingest never waits on Studio.
  let stopping = false;
  const stop = () => { stopping = true; shutdown.abort(); };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  while (!stopping) {
    const started = Date.now();
    try {
      const n = await syncPass(source);
      console.log(`sync: ${n} rows in ${Date.now() - started} ms`);
    } catch (e) {
      console.error(`sync pass failed (will retry): ${e.message}`);
    }
    for (let waited = 0; waited < 2000 && !stopping; waited += 100) await new Promise((r) => setTimeout(r, 100));
  }
  return 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message); process.exitCode = 1; });
}
