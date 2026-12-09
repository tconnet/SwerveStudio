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

export async function readView() {
  const db = studio();
  const { data, error } = await db.from(TABLE).select("title_id, payload, updated_at");
  if (error) throw new Error(`${TABLE}: ${error.message}`);

  // Studio titles, only for GUIDs Studio can hold (a suffixed forced-ingest GUID is not a uuid).
  const ids = [...new Set(data.map((r) => r.title_id).filter((id) => UUID.test(id ?? "")))];
  const titles = new Map();
  if (ids.length) {
    const t = await db.from("titles").select("id, title, type, season_number, episode_number, series_id, licensor_id")
      .in("id", ids).is("deleted_at", null);
    if (t.error) throw new Error(`titles: ${t.error.message}`);
    for (const row of t.data) titles.set(row.id.toLowerCase(), row);
  }

  // Licensors by exact name; anything not found stays visible, marked unresolved.
  const names = [...new Set(data.map((r) => r.payload?.licensor).filter(Boolean))];
  const licensors = new Map();
  if (names.length) {
    const l = await db.from("licensors").select("id, name").in("name", names).is("deleted_at", null);
    if (l.error) throw new Error(`licensors: ${l.error.message}`);
    for (const row of l.data) licensors.set(row.name, row);
  }

  return data.map((r) => {
    const name = r.payload?.licensor ?? "";
    const lic = licensors.get(name);
    return {
      title_id: r.title_id,
      stage: r.payload?.stage ?? null,
      studio: titles.get(String(r.title_id).toLowerCase()) ?? null,
      licensor: { name, resolved: !!lic, id: lic?.id ?? null },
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

async function syncPass(ledgerPath) {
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
  // One atomic upsert on the unique index prototype_pipeline_state_title_id_key. Rows are sorted so two
  // writers lock rows in the same order and cannot deadlock.
  rows.sort((a, b) => (a.title_id < b.title_id ? -1 : a.title_id > b.title_id ? 1 : 0));
  const { error } = await studio().from(TABLE).upsert(rows, { onConflict: "title_id" });
  if (error) throw new Error(`${TABLE} upsert: ${error.message}`);
  return rows.length;
}

// Mini side: CLI entry point.
async function main(argv) {
  const [command, ...rest] = argv;
  const ledger = rest[rest.indexOf("--ledger") + 1];
  if (command !== "sync" || !rest.includes("--ledger") || !ledger) {
    console.error("usage: prototype.mjs sync --ledger <path> [--once]");
    return 2;
  }
  if (rest.includes("--once")) {
    const n = await syncPass(ledger);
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
      const n = await syncPass(ledger);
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
