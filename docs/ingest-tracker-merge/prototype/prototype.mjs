// PROTOTYPE ONLY: ingest ledger -> prototype_pipeline_state (Studio) mirror, and the combined view.
// Disposable. The contract it must meet is in eval.test.mjs. This file is the only one the
// autoresearch loop edits (see program.md).

import { createClient } from "@supabase/supabase-js";

const TABLE = "prototype_pipeline_state";

function studio() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY are required");
  return createClient(url, key, { auth: { persistSession: false } });
}

// Studio side: the combined view served at GET /api/pipeline-prototype and /pipeline-prototype.
export async function readView() {
  const { data, error } = await studio().from(TABLE).select("title_id, payload, updated_at");
  if (error) throw new Error(`${TABLE}: ${error.message}`);
  return data.map((r) => ({
    title_id: r.title_id,
    stage: r.payload?.stage ?? null,
    studio: null,
    licensor: { name: r.payload?.licensor ?? "", resolved: false },
    pipeline: r.payload,
    updated_at: r.updated_at,
  }));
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
  const { error } = await studio().from(TABLE).insert(rows);
  if (error) throw new Error(`${TABLE} insert: ${error.message}`);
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
  if (!rest.includes("--once")) {
    console.error("sync: loop mode not implemented");
    return 1;
  }
  const n = await syncPass(ledger);
  console.log(`sync: ${n} rows`);
  return 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message); process.exitCode = 1; });
}
