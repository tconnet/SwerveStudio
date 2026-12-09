// FROZEN EVAL (second freeze) for the ingest-tracker <-> Swerve Studio pipeline prototype.
// Re-written once on 2026-12-09 when the spec changed (S8-S10 added; S1-S7 carried over verbatim),
// committed once, never edited afterwards. It supersedes the first freeze (fbd323f, 7 scenarios).
// If a scenario looks wrong, stop the loop and report it; changing this file invalidates every
// score in program-log.md.
//
// Run from the repo root:   node docs/ingest-tracker-merge/prototype/eval.test.mjs
// Output ends with one line: SCORE: <passed>/10   (/9 if no headless browser is found: S10 is then
// left out of the score, not stubbed)
// Optional, outside the score: PROTOTYPE_SCREENSHOT=<file.png> saves a screenshot of the rendered page
// while the fixtures are loaded (S10).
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
import { existsSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const PROTOTYPE = join(HERE, "prototype.mjs");
const OWNER_REF = "inltgbnnccsinqvyygnr";
const JAVI_REF = "hofkamcnscdlbboayusm";

if (existsSync(join(ROOT, ".env"))) process.loadEnvFile(join(ROOT, ".env"));
const { SUPABASE_URL, SUPABASE_SECRET_KEY, STUDIO_API_KEY, SUPABASE_PUBLISHABLE_KEY } = process.env;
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
  userId: null, browser: null, servers: new Set(),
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

// ── Headless browser (S10): any Chromium binary on this machine, driven over the DevTools protocol ──
// No library: the project has no browser dependency, so this talks CDP directly over a WebSocket.
function findBrowser() {
  const found = [process.env.PROTOTYPE_BROWSER];
  const pw = join(homedir(), "Library/Caches/ms-playwright");
  if (existsSync(pw)) {
    for (const d of readdirSync(pw).filter((n) => n.startsWith("chromium_headless_shell-")).sort().reverse()) {
      for (const arch of ["chrome-headless-shell-mac-arm64", "chrome-headless-shell-mac-x64"]) found.push(join(pw, d, arch, "chrome-headless-shell"));
    }
  }
  found.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
  return found.find((p) => p && existsSync(p)) ?? null;
}
const BROWSER = findBrowser();

async function launchBrowser() {
  const args = ["--remote-debugging-port=0", `--user-data-dir=${mkdtempSync(join(state.tmp, "browser-"))}`, "--no-first-run",
    "--no-default-browser-check", "--disable-gpu", "about:blank"];
  if (/Google Chrome$/.test(BROWSER)) args.unshift("--headless=new");
  const proc = spawn(BROWSER, args, { stdio: ["ignore", "ignore", "pipe"] });
  state.browser = proc;
  let err = "";
  const wsUrl = await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`browser did not start: ${err.slice(-300)}`)), 20_000);
    proc.stderr.on("data", (b) => {
      err += b;
      const m = err.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(timer); res(m[1]); }
    });
    proc.once("exit", () => rej(new Error(`browser exited: ${err.slice(-300)}`)));
  });
  const targets = await (await fetch(`http://127.0.0.1:${new URL(wsUrl).port}/json/list`)).json();
  const target = targets.find((t) => t.type === "page");
  if (!target) throw new Error("browser has no page target");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  let nextId = 0;
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    const p = m.id && pending.get(m.id);
    if (p) { pending.delete(m.id); m.error ? p.rej(new Error(`${m.error.message}`)) : p.res(m.result); }
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("DevTools connection failed")); });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++nextId;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result.value;
  return { send, evaluate, close: () => ws.close() };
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
    for (let i = 0; i < ids.length; i += 40) {
      const del = await admin.from("prototype_pipeline_state").delete().in("title_id", ids.slice(i, i + 40));
      if (del.error && !/does not exist|schema cache/i.test(del.error.message)) console.error(`cleanup prototype_pipeline_state: ${del.error.message}`);
    }
    if (state.browser?.exitCode === null) state.browser.kill("SIGKILL");
    for (const srv of state.servers) srv.close();
    if (state.userId) {
      const del = await admin.auth.admin.deleteUser(state.userId);
      if (del.error) console.error(`cleanup fixture user ${state.userId}: ${del.error.message}`);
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
    if (!BROWSER) console.log("S10 left out of the score: no headless browser found on this machine");
    console.log(`SCORE: ${passed}/${BROWSER ? 10 : 9}`);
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

  // S8: two sync processes started together against the same, fresh ledger batch, so their passes
  // overlap (both see all 40 titles as new at once). The table is sampled every 100 ms while they run,
  // because a duplicate can heal on a later pass; it is checked again after both have stopped.
  scenario("S8 two syncs running concurrently produce no duplicate rows", async () => {
    const ids = [];
    for (let i = 0; i < 40; i++) {
      const guid = randomUUID();
      ids.push(guid);
      ingestItem({ titleGuid: guid, title: `${RUN}-S8 concurrent ${i}`, licensor: state.licensor.name, contentType: "Series", stages: ["download", "caption"] });
    }
    const a = spawnSync([]);
    const b = spawnSync([]);
    const duplicated = new Map();
    try {
      const t0 = Date.now();
      while (Date.now() - t0 < 10_000) {
        const sample = await admin.from("prototype_pipeline_state").select("title_id").in("title_id", ids);
        if (sample.error) throw new Error(`sample: ${sample.error.message}`);
        const seen = new Map();
        for (const r of sample.data) seen.set(r.title_id, (seen.get(r.title_id) ?? 0) + 1);
        for (const [id, n] of seen) if (n > 1) duplicated.set(id, Math.max(n, duplicated.get(id) ?? 0));
        await sleep(100);
      }
      assert.equal(a.exitCode, null, `sync A must still be running: ${a.output()}`);
      assert.equal(b.exitCode, null, `sync B must still be running: ${b.output()}`);
    } finally {
      await Promise.all([stopChild(a), stopChild(b)]);
    }
    assert.equal(duplicated.size, 0, `${duplicated.size} of ${ids.length} title GUIDs had more than one row at some point while both syncs ran`);
    const stored = await admin.from("prototype_pipeline_state").select("title_id").in("title_id", ids);
    assert.ifError(stored.error);
    for (const id of ids) assert.equal(stored.data.filter((r) => r.title_id === id).length, 1, `prototype_pipeline_state rows for ${id} afterward`);
    const data = await view();
    for (const id of ids) assert.equal(rowsFor(data, id).length, 1, `view rows for ${id}`);
  });

  // S9: Studio is reachable but silent: the TCP connection is accepted and nothing is ever written back.
  // Bounds: the sync gives up on a request within 8 s, retries on its next pass within 6 s of giving up,
  // is still running, and exits 0 within 4 s of SIGTERM while a retry is in flight.
  scenario("S9 Studio accepts the connection and never answers: bounded timeout, retry, stays up, clean SIGTERM", async () => {
    const GIVE_UP_MS = 8000, RETRY_MS = 6000, SIGTERM_EXIT_MS = 4000;
    const conns = [];
    const sockets = new Set();
    const srv = net.createServer((sock) => {
      const c = { at: Date.now(), closedAt: null };
      conns.push(c);
      sockets.add(sock);
      sock.on("error", () => {});
      sock.on("close", () => { c.closedAt ??= Date.now(); sockets.delete(sock); });
      sock.resume(); // read and discard the request; never write a byte back
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    state.servers.add(srv);
    const loop = spawnSync([], { SUPABASE_URL: `http://127.0.0.1:${srv.address().port}` });
    try {
      for (let t = Date.now(); !conns.length && Date.now() - t < 10_000;) await sleep(50);
      assert.ok(conns.length >= 1, `the sync never connected to the silent host: ${loop.output()}`);
      const first = conns[0];

      for (let i = 0; i < 20; i++) {
        const t = performance.now();
        ingestItem({ titleGuid: randomUUID(), title: `${RUN}-S9 silent ${i}`, licensor: state.licensor.name, contentType: "Series", stages: ["download"] });
        const ms = performance.now() - t;
        assert.ok(ms < 500, `ledger write ${i} took ${ms.toFixed(0)} ms while Studio was silent`);
        await sleep(100);
      }

      for (let t = Date.now(); first.closedAt === null && Date.now() - first.at < GIVE_UP_MS + 500;) await sleep(50);
      assert.ok(first.closedAt !== null && first.closedAt - first.at <= GIVE_UP_MS,
        `the sync did not give up on a silent host within ${GIVE_UP_MS} ms: ${loop.output()}`);

      const retried = () => conns.some((c) => c !== first && c.at >= first.closedAt);
      for (let t = Date.now(); !retried() && Date.now() - t < RETRY_MS;) await sleep(50);
      assert.ok(retried(), `the sync did not retry within ${RETRY_MS} ms of giving up: ${loop.output()}`);
      assert.equal(loop.exitCode, null, `sync must stay up while Studio is silent: ${loop.output()}`);

      // SIGTERM while that retry is in flight (its connection is open and unanswered right now).
      loop.kill("SIGTERM");
      const exited = loop.exitCode !== null || loop.signalCode !== null ? "already"
        : await Promise.race([new Promise((r) => loop.once("exit", r)), sleep(SIGTERM_EXIT_MS).then(() => null)]);
      assert.notEqual(exited, null, `the sync did not exit within ${SIGTERM_EXIT_MS} ms of SIGTERM: ${loop.output()}`);
      assert.equal(loop.signalCode, null, "the sync must exit by itself, not be killed by a signal");
      assert.equal(loop.exitCode, 0, `the sync must exit 0 on SIGTERM: ${loop.output()}`);
    } finally {
      await stopChild(loop);
      for (const sock of sockets) sock.destroy();
      srv.close();
    }
  });

  // S10: the HTML page, in a real (headless) browser with a signed-in fixture user. Not the JSON route.
  // Left out entirely (not stubbed) when no headless browser is found.
  if (BROWSER) scenario("S10 the page renders a PROTO- title with its pipeline stage and licensor resolution state", async () => {
    // Make sure Studio holds the ledger's newest state, then work out what the page must show.
    const synced = await syncOnce();
    assert.equal(synced.code, 0, `sync --once failed: ${synced.output}`);
    const ledgerStage = (videoId) => state.ledger.prepare("SELECT stage FROM stage_events WHERE video_id = ? ORDER BY event_id DESC LIMIT 1").get(videoId).stage;
    const s1Stage = ledgerStage(state.ids.s1Video);
    assert.ok(s1Stage, "fixture invariant: S1 has a stage");

    // A signed-in fixture user (PROTO-, @swerve.tv as Studio requires), deleted at teardown.
    const email = `${RUN.toLowerCase()}@swerve.tv`;
    const password = `${randomUUID()}Aa1!`;
    const made = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    assert.ifError(made.error);
    state.userId = made.data.user.id;
    const jar = new Map();
    const ssr = createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (list) => { for (const { name, value } of list) jar.set(name, value); } },
    });
    const signedIn = await ssr.auth.signInWithPassword({ email, password });
    assert.ifError(signedIn.error);
    await sleep(300);
    assert.ok(jar.size > 0, "sign-in produced no session cookies");

    const cdp = await launchBrowser();
    try {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await cdp.send("Network.enable");
      for (const [name, value] of jar) await cdp.send("Network.setCookie", { name, value, url: state.base });
      await cdp.send("Page.navigate", { url: `${state.base}/pipeline-prototype` });
      const rowText = (needle) => cdp.evaluate(`(() => {
        const el = [...document.querySelectorAll("tr, li, [role=row]")].find((e) => e.innerText.includes(${JSON.stringify(needle)}));
        return el ? el.innerText : null;
      })()`);
      let s1Row = null;
      for (const deadline = Date.now() + 150_000; Date.now() < deadline && !s1Row;) {
        await sleep(500);
        try { s1Row = await rowText(state.ids.s1); } catch {}
      }
      const path = await cdp.evaluate("location.pathname");
      assert.equal(path, "/pipeline-prototype", `the browser ended up at ${path}, not on the page`);
      assert.ok(s1Row, `the page never showed the fixture title GUID. Page text: ${String(await cdp.evaluate("document.body.innerText")).slice(0, 500)}`);

      assert.ok(s1Row.includes(state.title.title), `row lacks the Studio title: ${s1Row}`);
      assert.ok(s1Row.includes(s1Stage), `row lacks the pipeline stage "${s1Stage}": ${s1Row}`);
      assert.ok(s1Row.includes(state.licensor.name), `row lacks the licensor name: ${s1Row}`);
      assert.ok(!/unresolved/i.test(s1Row), `a licensor that exists in Studio must not be shown as unresolved: ${s1Row}`);

      const s5Row = await rowText(state.ids.s5);
      assert.ok(s5Row, "the page did not show the unknown-licensor fixture");
      assert.ok(s5Row.includes(state.ids.s5Licensor), `row lacks the licensor name: ${s5Row}`);
      assert.ok(/unresolved/i.test(s5Row), `an unknown licensor must be shown as unresolved: ${s5Row}`);
      const s5Video = state.ledger.prepare("SELECT video_id FROM episode_identity_reservations WHERE title_guid = ?").get(state.ids.s5).video_id;
      assert.ok(s5Row.includes(ledgerStage(s5Video)), `row lacks the pipeline stage: ${s5Row}`);

      if (process.env.PROTOTYPE_SCREENSHOT) { // outside the score
        await sleep(500);
        const m = await cdp.send("Page.getLayoutMetrics");
        const shot = await cdp.send("Page.captureScreenshot", {
          format: "png", captureBeyondViewport: true,
          clip: { x: 0, y: 0, width: 1280, height: Math.min(900, Math.ceil(m.cssContentSize.height)), scale: 1 },
        });
        writeFileSync(process.env.PROTOTYPE_SCREENSHOT, Buffer.from(shot.data, "base64"));
      }
    } finally {
      cdp.close();
    }
  });
});
