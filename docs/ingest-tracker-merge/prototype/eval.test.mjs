// FROZEN EVAL for the ingest-tracker <-> Swerve Studio pipeline prototype.
// Written once, committed with the baseline, never edited afterwards. If a scenario looks wrong,
// stop the loop and report it; changing this file invalidates every score in program-log.md.
//
// Run from the repo root:   node docs/ingest-tracker-merge/prototype/eval.test.mjs
// Output ends with one line: SCORE: <passed>/7
//
// ── Contract the implementation must meet ──────────────────────────────────────────────────────
// 1. CLI (the mini side; reads the ledger, writes Studio):
//      node docs/ingest-tracker-merge/prototype/prototype.mjs sync --ledger <path> [--once]
//    --once: one pass, then exit 0 on success. Without --once: keep syncing until SIGTERM.
//    Studio connection comes from SUPABASE_URL and SUPABASE_SECRET_KEY in the environment.
// 2. HTTP (the Studio side): GET /api/pipeline-prototype with "Authorization: Bearer <STUDIO_API_KEY>"
//    returns 200 and JSON { data: Row[] }, one Row per pipeline title:
//      { title_id: string,                      // the ledger's title GUID, verbatim
//        stage: string | null,                  // stage of the newest stage_events row (highest event_id)
//        studio: null | { title: string, ... }, // the Studio titles row whose id = title_id, else null
//        licensor: { name: string, resolved: boolean } }  // ledger licensor; resolved = exists in Studio
// 3. Ledger: a SQLite file owned by ingest. Its shape below is a subset of the real
//    mini_ingest_contract.py (work_items, episode_identity_reservations, stage_events). Two columns
//    are prototype assumptions, not real ledger columns: work_items.licensor and
//    work_items.content_type (in production they come from the feed package and source profile).
//    The eval writes the ledger directly, the way ingest does. The sync only reads it.
//
// ── Fixture rules ──────────────────────────────────────────────────────────────────────────────
// Everything the eval creates is named PROTO-<run>; it deletes exactly what it created on teardown,
// by id. It never reads the Master Tracker or any Studio title it did not create. It refuses to run
// against any Supabase project but the owner's development project.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const PROTOTYPE = join(HERE, "prototype.mjs");
const OWNER_REF = "inltgbnnccsinqvyygnr";
const JAVI_REF = "hofkamcnscdlbboayusm";

if (existsSync(join(ROOT, ".env"))) process.loadEnvFile(join(ROOT, ".env"));
const { SUPABASE_URL, SUPABASE_SECRET_KEY, STUDIO_API_KEY } = process.env;
if (!SUPABASE_URL?.includes(`${OWNER_REF}.supabase.co`) || SUPABASE_URL.includes(JAVI_REF)) {
  console.error(`Refusing to run: SUPABASE_URL must be the owner's dev project ${OWNER_REF}.`);
  process.exit(2);
}
if (!SUPABASE_SECRET_KEY || !STUDIO_API_KEY) {
  console.error("Refusing to run: SUPABASE_SECRET_KEY and STUDIO_API_KEY are required in .env.");
  process.exit(2);
}
// service_role may not DELETE licensors (Studio soft-deletes them), so the fixture licensor is removed
// through the database URL. It must also be the owner's dev project.
const { SUPABASE_DB_URL } = process.env;
if (!SUPABASE_DB_URL?.includes(`://postgres.${OWNER_REF}:`) || SUPABASE_DB_URL.includes(JAVI_REF)) {
  console.error(`Refusing to run: SUPABASE_DB_URL must be the owner's dev project ${OWNER_REF}.`);
  process.exit(2);
}
function deleteFixtureLicensor(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error(`not a uuid: ${id}`);
  execFileSync("npx", ["supabase", "db", "query", `--remote=${SUPABASE_DB_URL}`, "--yes", "--output-format=json",
    `delete from public.licensors where id = '${id}' and name like 'PROTO-%'`], { cwd: ROOT, stdio: "pipe", timeout: 60_000 });
}

const RUN = `PROTO-${Date.now().toString(36)}`;
const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();

const state = {
  tmp: null, ledgerPath: null, ledger: null, next: null, base: null, children: new Set(),
  licensor: null, title: null, firstSync: null, ids: {}, cleanupIds: new Set(),
};
const results = {};

// ── Ledger (ingest side) ───────────────────────────────────────────────────────────────────────
const LEDGER_SCHEMA = `
CREATE TABLE work_items (
  video_id TEXT PRIMARY KEY,
  source_key TEXT NOT NULL,
  source_name TEXT NOT NULL,
  priority TEXT NOT NULL CHECK(priority IN ('P1','P2','P3')),
  source_published_at_utc TEXT NOT NULL,
  title TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('queued','running','held','failed','complete')),
  hold_reason TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  licensor TEXT,       -- prototype assumption
  content_type TEXT    -- prototype assumption
);
CREATE TABLE episode_identity_reservations (
  video_id TEXT PRIMARY KEY REFERENCES work_items(video_id),
  source_key TEXT NOT NULL,
  swerve_channel TEXT NOT NULL CHECK(swerve_channel IN ('SST','MTN')),
  series_guid TEXT NOT NULL,
  title_guid TEXT NOT NULL UNIQUE,
  season INTEGER NOT NULL CHECK(season > 0),
  episode_number INTEGER NOT NULL CHECK(episode_number > 0),
  reserved_at_utc TEXT NOT NULL,
  UNIQUE(series_guid, season, episode_number)
);
CREATE TABLE stage_events (
  event_id INTEGER PRIMARY KEY AUTOINCREMENT,
  video_id TEXT NOT NULL REFERENCES work_items(video_id),
  stage TEXT NOT NULL CHECK(stage IN ('download','technical_qc','caption','metadata','ad_breaks','hub_transition_render','asset_plan','package','upload','mrss_publish','frequency_ingest','tracker_sync')),
  attempt INTEGER NOT NULL CHECK(attempt > 0),
  state TEXT NOT NULL CHECK(state IN ('running','succeeded','failed','held','skipped')),
  occurred_at_utc TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  UNIQUE(video_id, stage, attempt)
);`;

let videoSeq = 0;
// One ingest write: a work item, its identity reservation and its stage events, in one transaction.
function ingestItem({ titleGuid, title, licensor, contentType, stages }) {
  const videoId = `${RUN}-v${++videoSeq}`;
  const db = state.ledger;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(`INSERT INTO work_items (video_id, source_key, source_name, priority, source_published_at_utc, title, state,
      created_at_utc, updated_at_utc, licensor, content_type) VALUES (?, 'proto', ?, 'P2', ?, ?, 'running', ?, ?, ?, ?)`)
      .run(videoId, RUN, now(), title, now(), now(), licensor, contentType);
    db.prepare(`INSERT INTO episode_identity_reservations (video_id, source_key, swerve_channel, series_guid, title_guid,
      season, episode_number, reserved_at_utc) VALUES (?, 'proto', 'SST', ?, ?, 1, 1, ?)`)
      .run(videoId, randomUUID(), titleGuid, now());
    for (const stage of stages) {
      db.prepare(`INSERT INTO stage_events (video_id, stage, attempt, state, occurred_at_utc, detail_json)
        VALUES (?, ?, 1, 'succeeded', ?, '{}')`).run(videoId, stage, now());
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  state.cleanupIds.add(titleGuid);
  return videoId;
}

function ingestStage(videoId, stage) {
  state.ledger.prepare(`INSERT INTO stage_events (video_id, stage, attempt, state, occurred_at_utc, detail_json)
    VALUES (?, ?, 1, 'succeeded', ?, '{}')`).run(videoId, stage, now());
}

// ── Processes ──────────────────────────────────────────────────────────────────────────────────
async function freePort() {
  const srv = net.createServer();
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address();
  await new Promise((r) => srv.close(r));
  return port;
}

function spawnSync(args, env = {}) {
  const child = spawn(process.execPath, [PROTOTYPE, "sync", "--ledger", state.ledgerPath, ...args], {
    cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (b) => { out += b; });
  child.stderr.on("data", (b) => { out += b; });
  child.output = () => out.slice(-2000);
  state.children.add(child);
  child.once("exit", () => state.children.delete(child));
  return child;
}

function syncOnce(env = {}, timeoutMs = 60_000) {
  const child = spawnSync(["--once"], env);
  return new Promise((resolveRun) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.once("exit", (code, signal) => { clearTimeout(timer); resolveRun({ code, signal, output: child.output() }); });
  });
}

async function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([new Promise((r) => child.once("exit", r)), sleep(5000)]);
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}

async function view() {
  const res = await fetch(`${state.base}/api/pipeline-prototype`, { headers: { Authorization: `Bearer ${STUDIO_API_KEY}` } });
  if (res.status !== 200) throw new Error(`GET /api/pipeline-prototype returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = await res.json();
  if (!Array.isArray(body?.data)) throw new Error("GET /api/pipeline-prototype did not return { data: [] }");
  return body.data;
}
const rowsFor = (data, id) => data.filter((r) => r && r.title_id === id);
function oneRow(data, id) {
  const rows = rowsFor(data, id);
  assert.equal(rows.length, 1, `expected exactly one view row for ${id}, got ${rows.length}`);
  return rows[0];
}

// Each scenario is pass/fail; a thrown error or failed assertion is a fail.
function scenario(name, fn) {
  test(name, async () => {
    results[name] = false;
    await fn();
    results[name] = true;
  });
}

describe("pipeline prototype", { concurrency: false }, () => {
  before(async () => {
    state.tmp = mkdtempSync(join(tmpdir(), "pipeline-prototype-eval-"));
    state.ledgerPath = join(state.tmp, "ledger.sqlite");
    state.ledger = new DatabaseSync(state.ledgerPath);
    state.ledger.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
    state.ledger.exec(LEDGER_SCHEMA);

    // Studio fixtures: one licensor and one title, both PROTO-.
    const lic = await admin.from("licensors").insert({ name: `${RUN}-Licensor` }).select("id, name").single();
    if (lic.error) throw new Error(`fixture licensor: ${lic.error.message}`);
    state.licensor = lic.data;
    const titleId = randomUUID();
    const ttl = await admin.from("titles").insert({
      id: titleId, title: `${RUN}-S1 Title`, type: "Series", licensor_id: state.licensor.id,
    }).select("id, title").single();
    if (ttl.error) throw new Error(`fixture title: ${ttl.error.message}`);
    state.title = ttl.data;

    // Ledger fixtures for S1/S2/S5 (positive control), S3, S4, S5.
    state.ids.s1 = titleId;
    state.ids.s1Video = ingestItem({ titleGuid: titleId, title: `${RUN}-S1 Title`, licensor: state.licensor.name, contentType: "Series", stages: ["download", "caption", "upload"] });
    state.ids.s3 = `${randomUUID()}-1`;
    ingestItem({ titleGuid: state.ids.s3, title: `${RUN}-S3 forced ingest`, licensor: state.licensor.name, contentType: "Series", stages: ["download", "package"] });
    state.ids.s4 = randomUUID();
    ingestItem({ titleGuid: state.ids.s4, title: `${RUN}-S4 rejected type`, licensor: state.licensor.name, contentType: "Sports", stages: ["download", "caption"] });
    state.ids.s5 = randomUUID();
    state.ids.s5Licensor = `${RUN}-NoSuchLicensor`;
    ingestItem({ titleGuid: state.ids.s5, title: `${RUN}-S5 unknown licensor`, licensor: state.ids.s5Licensor, contentType: "Series", stages: ["download", "metadata"] });

    // Studio server (the view), on a free port.
    const port = await freePort();
    state.base = `http://127.0.0.1:${port}`;
    const log = openSync(join(state.tmp, "next-dev.log"), "a");
    state.next = spawn(process.execPath, [join(ROOT, "node_modules/next/dist/bin/next"), "dev", "--port", String(port)], {
      cwd: ROOT, env: { ...process.env }, stdio: ["ignore", log, log], detached: true,
    });
    const deadline = Date.now() + 180_000;
    for (;;) {
      try { await fetch(`${state.base}/api/pipeline-prototype`, { headers: { Authorization: `Bearer ${STUDIO_API_KEY}` } }); break; } catch {}
      if (state.next.exitCode !== null) throw new Error(`next dev exited: ${readFileSync(join(state.tmp, "next-dev.log"), "utf8").slice(-1500)}`);
      if (Date.now() > deadline) throw new Error("next dev did not answer within 180 s");
      await sleep(1000);
    }

    state.firstSync = await syncOnce();
  });

  after(async () => {
    for (const child of [...state.children]) await stopChild(child);
    const ids = [...state.cleanupIds];
    if (ids.length) {
      const del = await admin.from("prototype_pipeline_state").delete().in("title_id", ids);
      if (del.error && !/does not exist|schema cache/i.test(del.error.message)) console.error(`cleanup prototype_pipeline_state: ${del.error.message}`);
    }
    if (state.title?.title?.startsWith("PROTO-")) {
      const del = await admin.from("titles").delete().eq("id", state.title.id);
      if (del.error) console.error(`cleanup title: ${del.error.message}`);
    }
    if (state.licensor?.name?.startsWith("PROTO-")) {
      try { deleteFixtureLicensor(state.licensor.id); }
      catch (e) { console.error(`cleanup licensor: ${String(e.stderr ?? e.message).replace(/postgres(ql)?:\/\/\S+/g, "<db-url>").slice(0, 300)}`); }
    }
    if (state.next?.pid) { try { process.kill(-state.next.pid, "SIGTERM"); } catch {} }
    try { state.ledger?.close(); } catch {}
    if (state.tmp) rmSync(state.tmp, { recursive: true, force: true });

    const names = Object.keys(results).sort();
    const passed = names.filter((n) => results[n]).length;
    for (const n of names) console.log(`${results[n] ? "PASS" : "FAIL"}  ${n}`);
    console.log(`SCORE: ${passed}/7`);
  });

  scenario("S1 Studio title with pipeline activity shows Studio metadata and current stage", async () => {
    assert.equal(state.firstSync.code, 0, `first sync --once failed: ${state.firstSync.output}`);
    const row = oneRow(await view(), state.ids.s1);
    assert.equal(row.studio?.title, state.title.title, "Studio metadata (title) missing from the view row");
    assert.equal(row.stage, "upload", "stage should be the newest stage event");
  });

  scenario("S3 non-UUID title GUID (forced-ingest suffix) appears without a titles row", async () => {
    const row = oneRow(await view(), state.ids.s3);
    assert.equal(row.studio, null);
    assert.equal(row.stage, "package");
  });

  scenario("S4 content Type that Studio rejects appears without a titles row", async () => {
    const check = await admin.from("titles").select("id").eq("id", state.ids.s4);
    assert.ifError(check.error);
    assert.equal(check.data.length, 0, "fixture invariant: no titles row for S4");
    const row = oneRow(await view(), state.ids.s4);
    assert.equal(row.studio, null);
    assert.equal(row.stage, "caption");
  });

  scenario("S5 unknown licensor is shown unresolved, not dropped or blank", async () => {
    const data = await view();
    const row = oneRow(data, state.ids.s5);
    assert.deepEqual({ name: row.licensor?.name, resolved: row.licensor?.resolved }, { name: state.ids.s5Licensor, resolved: false });
    const control = oneRow(data, state.ids.s1);
    assert.deepEqual({ name: control.licensor?.name, resolved: control.licensor?.resolved }, { name: state.licensor.name, resolved: true },
      "positive control: a licensor that exists in Studio must be resolved");
  });

  scenario("S7 running the sync twice produces no duplicate rows", async () => {
    assert.equal(state.firstSync.code, 0, `first sync --once failed: ${state.firstSync.output}`);
    const second = await syncOnce();
    assert.equal(second.code, 0, `second sync --once failed: ${second.output}`);
    const ids = [state.ids.s1, state.ids.s3, state.ids.s4, state.ids.s5];
    const stored = await admin.from("prototype_pipeline_state").select("title_id").in("title_id", ids);
    assert.ifError(stored.error);
    for (const id of ids) assert.equal(stored.data.filter((r) => r.title_id === id).length, 1, `prototype_pipeline_state rows for ${id}`);
    const data = await view();
    for (const id of ids) assert.equal(rowsFor(data, id).length, 1, `view rows for ${id}`);
  });

  scenario("S2 a stage event written to the ledger is visible in the view within 10 s", async () => {
    const loop = spawnSync([]);
    await sleep(3000);
    assert.equal(loop.exitCode, null, `sync loop exited early: ${loop.output()}`);
    const t0 = Date.now();
    ingestStage(state.ids.s1Video, "mrss_publish");
    let seen = null;
    while (Date.now() - t0 <= 10_000) {
      try {
        const rows = rowsFor(await view(), state.ids.s1);
        if (rows.length === 1 && rows[0].stage === "mrss_publish") { seen = Date.now() - t0; break; }
      } catch {}
      await sleep(250);
    }
    await stopChild(loop);
    assert.ok(seen !== null && seen <= 10_000, `stage not visible within 10 s (sync output: ${loop.output()})`);
  });

  scenario("S6 Studio unreachable: ledger writes succeed and ingest does not block", async () => {
    const dead = `http://127.0.0.1:${await freePort()}`;
    const loop = spawnSync([], { SUPABASE_URL: dead });
    await sleep(3000);
    assert.equal(loop.exitCode, null, `sync must keep running while Studio is unreachable: ${loop.output()}`);
    const written = [];
    for (let i = 0; i < 20; i++) {
      const t = performance.now();
      const guid = randomUUID();
      const videoId = ingestItem({ titleGuid: guid, title: `${RUN}-S6 offline ${i}`, licensor: state.licensor.name, contentType: "Series", stages: ["download"] });
      const ms = performance.now() - t;
      assert.ok(ms < 500, `ledger write ${i} took ${ms.toFixed(0)} ms while Studio was unreachable`);
      written.push(videoId);
      await sleep(100);
    }
    const count = state.ledger.prepare(`SELECT count(*) AS n FROM work_items WHERE video_id IN (${written.map(() => "?").join(",")})`).get(...written).n;
    assert.equal(count, 20, "all 20 ledger writes must be present");
    assert.equal(loop.exitCode, null, `sync must still be running after the writes: ${loop.output()}`);
    await stopChild(loop);
  });
});
