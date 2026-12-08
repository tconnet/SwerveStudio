#!/usr/bin/env node
// Import a Master Tracker tab into Supabase.
// Columns are matched by HEADER NAME, not position, because people add/remove
// columns in the sheet. Rows are upserted, so re-running is safe.
//
// Usage:
//   npm run import:mt -- <licensors|series|titles|renamed> [--limit N] [--dry-run] [--from-file values.json]
//   (renamed reads two tabs; offline use --from-file <Renamed Titles.json> --titles-file <Titles.json>)
// Import order matters: licensors -> series -> titles (series link to licensors by name).
// Needs in .env: SUPABASE_DB_URL, and (unless --from-file) MASTER_TRACKER_ID, GOOGLE_SHEETS_API_KEY

import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// ── Tab configs: sheet header -> [db column, type] ─────────────────────────
const TABLES = {
  licensors: {
    tab: "Licensors",
    table: "public.licensors",
    conflict: "name",
    required: ["Licensor"],
    map: {
      "Licensor": ["name", "text"],
      "Licensor ID": ["code", "text"],
    },
  },
  series: {
    tab: "Series",
    table: "public.series",
    conflict: "id",
    required: ["GUID", "Series Name"],
    map: {
      "GUID": ["id", "uuid"],
      "Series Name": ["name", "text"],
      "Sling ID": ["sling_id", "text"],
      "TMS ID": ["tms_id", "text"],
      "Synopsis": ["synopsis", "text"],
      "Short Synopsis (<110 Char)": ["short_synopsis", "text"],
      "Release Date YYYY-MM-DD": ["release_date", "date"],
      "Rating": ["rating", "text"],
      "Main Cast": ["main_cast", "text"],
      "Tags": ["tags", "list"],
      "Default Art Filename": ["default_art_filename", "text"],
      "Background Art Filename": ["background_art_filename", "text"],
      "Vertical Art Filename": ["vertical_art_filename", "text"],
      "Box Art Filename": ["box_art_filename", "text"],
      "Hero Art Filename": ["hero_art_filename", "text"],
      "Country": ["country", "upper"],
    },
    extra: { licensor_id: licensorLink("Licensor") },
    // Same rules as the DB constraints; bad rows are skipped and reported instead of failing the batch.
    lookups: ["genres", "countries"],
    validate: (get, lk) => commonChecks(get, lk, {
      synopsis: "Synopsis", shortSynopsis: "Short Synopsis (<110 Char)", country: "Country",
    }),
    after: genreSync("series_genres", "series_id", "GUID"),
    warnUnlinkedLicensor: { idHeader: "GUID", licensorHeader: "Licensor", table: "public.series", label: "name" },
  },
  titles: {
    tab: "Titles",
    table: "public.titles",
    conflict: "id",
    required: ["Title GUID", "Title"],
    map: {
      "Title GUID": ["id", "uuid"],
      "Title": ["title", "text"],
      "Type": ["type", "text"],
      "Synopsis": ["synopsis", "text"],
      "Short Synopsis (< 110 Char)": ["short_synopsis", "text"],
      "Series GUID": ["series_id", "uuid"],
      "S#": ["season_number", "int"],
      "E#": ["episode_number", "int"],
      "Rating": ["rating", "text"],
      "Duration": ["duration_minutes", "numeric"],
      "Release Date YYYY-MM-DD": ["release_date", "date"],
      "Country of Origin": ["country_of_origin", "upper"],
      "Tags": ["tags", "list"],
      "Main Cast": ["main_cast", "text"],
      "File Path Formula": ["file_path", "text"],
      "Asset Filename Formula": ["asset_filename", "text"],
      "Original Video Filename": ["original_video_filename", "text"],
      "Original Captions Filename": ["original_captions_filename", "text"],
      "Original Art Filename": ["original_art_filename", "text"],
      "Textless Art Filename": ["textless_art_filename", "text"],
      "Vertical Art Filename": ["vertical_art_filename", "text"],
      "Women": ["women", "bool"],
      "TMS ID": ["tms_id", "text"],
      "Ad Breaks Frames": ["ad_break_frames", "array"],
      "Sling ID": ["sling_id", "text"],
      "Sling Category": ["sling_category", "text"],
      "Analytics Category": ["analytics_category", "text"],
      "Deal ID": ["deal_id", "text"],
    },
    extra: { licensor_id: licensorLink("Distributor") },
    lookups: ["genres", "countries"],
    validate: (get, lk) => {
      const errs = commonChecks(get, lk, {
        synopsis: "Synopsis", shortSynopsis: "Short Synopsis (< 110 Char)", country: "Country of Origin",
      });
      const guid = get("Title GUID");
      if (!UUID.test(guid)) errs.push(`Title GUID "${guid}" is not a valid GUID`);
      const seriesGuid = get("Series GUID");
      if (seriesGuid && !UUID.test(seriesGuid)) errs.push(`Series GUID "${seriesGuid}" is not a valid GUID`);
      const type = get("Type");
      if (type && !TITLE_TYPES.includes(type)) errs.push(`Type "${type}" not in ${TITLE_TYPES.join(", ")}`);
      const cat = get("Sling Category");
      if (cat && !SLING_CATEGORIES.includes(cat)) errs.push(`Sling Category "${cat}" not in ${SLING_CATEGORIES.join(", ")}`);
      const badTc = splitList(get("Ad Breaks Frames")).filter((t) => !TIMECODE.test(t));
      if (badTc.length) errs.push(`Ad Breaks Frames not HH:MM:SS;FF (FF 00-29): ${badTc.slice(0, 3).join(", ")}${badTc.length > 3 ? ", ..." : ""}`);
      return errs;
    },
    after: genreSync("title_genres", "title_id", "Title GUID"),
    warnUnlinkedLicensor: { idHeader: "Title GUID", licensorHeader: "Distributor", table: "public.titles", label: "title" },
  },
  renamed: {
    // Previous names come from two places in the MT; both are merged and de-duplicated.
    sources: [
      { tab: "Renamed Titles", fileFlag: "--from-file", cols: { "Title GUID": "Title GUID", "Old Titles": "Old Title" } },
      { tab: "Titles", fileFlag: "--titles-file", cols: { "Title GUID": "Title GUID", "Old Title": "Old Title" } },
    ],
    tab: "Renamed Titles + Titles (Old Title)",
    table: "public.renamed_titles",
    conflict: "title_id, old_title",   // already there -> left as is
    required: ["Title GUID", "Old Title"],
    map: {
      "Title GUID": ["title_id", "uuid"],
      "Old Title": ["old_title", "text"],
    },
    validate: (get) => {
      const guid = get("Title GUID");
      return UUID.test(guid) ? [] : [`Title GUID "${guid}" is not a valid GUID`];
    },
  },
};

// ── Args / env ─────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const NAME = args[0];
const cfg = TABLES[NAME];
if (!cfg) { console.error(`Usage: import:mt -- <${Object.keys(TABLES).join("|")}> [--limit N] [--dry-run] [--from-file f.json]`); process.exit(1); }
const LIMIT = flag("--limit") ? Number(flag("--limit")) : Infinity;
const DRY_RUN = args.includes("--dry-run");
const FROM_FILE = flag("--from-file");

const { MASTER_TRACKER_ID, GOOGLE_SHEETS_API_KEY, SUPABASE_DB_URL } = process.env;
const needed = { ...(DRY_RUN ? {} : { SUPABASE_DB_URL }), ...(FROM_FILE ? {} : { MASTER_TRACKER_ID, GOOGLE_SHEETS_API_KEY }) };
for (const [k, v] of Object.entries(needed)) if (!v) { console.error(`Missing ${k} in .env`); process.exit(1); }

// ── Helpers ────────────────────────────────────────────────────────────────
// Keep these in sync with the CHECK constraints in supabase/migrations.
const RATINGS = ["G", "PG", "PG13", "TV-G", "TV-PG", "TV-14"];
const TITLE_TYPES = ["Movie", "Series", "Event", "Live Event"];
const SLING_CATEGORIES = ["MMA", "Bare Knuckle", "Boxing", "Movies / Documentries", "Pub Sports", "Other Sports", "Podcasts"];
const TIMECODE = /^[0-9]{2}:[0-5][0-9]:[0-5][0-9];[0-2][0-9]$/; // SMPTE drop-frame HH:MM:SS;FF
const SYNOPSIS_MAX = 250;
const SHORT_SYNOPSIS_MAX = 110;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Rules shared by series and titles.
function commonChecks(get, lk, h) {
  const errs = [];
  const sling = get("Sling ID");
  if (sling && !/^[0-9]{12}$/.test(sling)) errs.push(`Sling ID "${sling}" is not 12 digits`);
  const syn = get(h.synopsis);
  if (syn.length > SYNOPSIS_MAX) errs.push(`Synopsis is ${syn.length} chars (max ${SYNOPSIS_MAX})`);
  const short = get(h.shortSynopsis);
  if (short.length > SHORT_SYNOPSIS_MAX) errs.push(`Short Synopsis is ${short.length} chars (max ${SHORT_SYNOPSIS_MAX})`);
  const date = get("Release Date YYYY-MM-DD");
  if (date && !isValidDate(date)) errs.push(`Release Date "${date}" is not a valid YYYY-MM-DD date`);
  const rating = get("Rating");
  if (rating && !RATINGS.includes(rating)) errs.push(`Rating "${rating}" not in ${RATINGS.join(", ")}`);
  const country = get(h.country).toUpperCase();
  if (country && lk.countries && !lk.countries.has(country)) errs.push(`Country "${country}" is not an ISO 3166-1 alpha-2 code`);
  const bad = splitList(get("Genre")).filter((g) => lk.genres && !lk.genres.has(g.toLowerCase()));
  if (bad.length) errs.push(`Unknown genre(s): ${bad.join(", ")}`);
  return errs;
}

// licensor_id from the licensor's exact name; null when it isn't in public.licensors.
function licensorLink(header) {
  return (get) => {
    const n = get(header);
    return n ? `(select id from public.licensors where name = ${q(n)})` : "null";
  };
}

// Replace each imported row's genres with the sheet's list (order kept; first = primary).
function genreSync(linkTable, fkCol, idHeader) {
  return (picked, getter) => {
    const ids = picked.map((r) => `${q(getter(r)(idHeader))}::uuid`);
    const pairs = picked.flatMap((r) => {
      const get = getter(r);
      return [...new Set(splitList(get("Genre")).map((g) => g.toLowerCase()))]
        .map((g, i) => `(${q(get(idHeader))}::uuid, ${q(g)}, ${i})`);
    });
    let s = `delete from public.${linkTable} where ${fkCol} in (${ids.join(", ")});\n`;
    if (pairs.length) s += `insert into public.${linkTable} (${fkCol}, genre_id, position)\n` +
      `select v.ref_id, g.id, v.pos from (values\n${pairs.join(",\n")}\n) as v(ref_id, name, pos)\n` +
      `join public.genres g on g.name = v.name;\n`;
    return s;
  };
}
function splitList(v) { return (v ?? "").split(",").map((x) => x.trim()).filter(Boolean); }
function isValidDate(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
// Never let a failed command print its arguments: they contain the DB password.
function runSupabase(cliArgs, opts = {}) {
  try {
    return execFileSync("npx", ["supabase", ...cliArgs], { encoding: "utf8", ...opts });
  } catch (e) {
    const msg = String(e.stdout ?? "").match(/"message":"((?:[^"\\]|\\.)*)"/)?.[1] ?? "unknown error";
    throw new Error(`supabase ${cliArgs[0]} ${cliArgs[1] ?? ""} failed: ${msg.replace(/postgres(ql)?:\/\/\S+/g, "<db-url>")}`);
  }
}
function dbQuery(sqlText) {
  const out = runSupabase(["db", "query", `--remote=${SUPABASE_DB_URL}`, "--read-only", "--output-format=json", sqlText],
    { stdio: ["ignore", "pipe", "pipe"] });
  const parsed = JSON.parse(out); return Array.isArray(parsed) ? parsed : parsed.rows;
}
const LOOKUP_SQL = {
  genres: ["select name as v from public.genres", (v) => v],
  countries: ["select code as v from public.countries", (v) => v.trim()],
};
function q(s) { return `'${String(s).replace(/'/g, "''")}'`; }
function toSql(raw, type) {
  const v = (raw ?? "").trim();
  if (v === "" || v === "?") return type === "list" ? "'{}'::text[]" : type === "bool" ? "false" : "null";
  switch (type) {
    case "int": return /^-?\d+$/.test(v) ? v : "null";
    case "numeric": return /^-?\d+(\.\d+)?$/.test(v) ? v : "null";
    case "bool": return v.toUpperCase() === "TRUE" ? "true" : "false";
    case "date": return isValidDate(v) ? `${q(v)}::date` : "null";
    case "uuid": return `${q(v)}::uuid`;
    case "upper": return q(v.toUpperCase());
    case "array": {
      const items = splitList(v);
      return items.length ? `array[${items.map(q).join(",")}]::text[]` : "null";
    }
    case "list": {
      const items = v.split(",").map((x) => x.trim()).filter(Boolean);
      return items.length ? `array[${items.map(q).join(",")}]::text[]` : "'{}'::text[]";
    }
    default: return q(v);
  }
}

// ── Read the sheet ─────────────────────────────────────────────────────────
async function readTab(tab, file) {
  if (file) return JSON.parse(readFileSync(file, "utf8")).values;
  const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${MASTER_TRACKER_ID}/values/${encodeURIComponent(tab)}`);
  url.searchParams.set("key", GOOGLE_SHEETS_API_KEY);
  const res = await fetch(url);
  const b = await res.json();
  if (!res.ok) { console.error(`Sheets API error (${tab}):`, b.error?.message); process.exit(1); }
  return b.values;
}

let values;
if (cfg.sources) {
  // Several tabs -> one table: map each tab's columns onto a common header, drop duplicates.
  const out = [Object.keys(cfg.map)];
  const seen = new Set();
  for (const src of cfg.sources) {
    const file = flag(src.fileFlag);
    if (FROM_FILE && !file) { console.warn(`⚠️  ${src.tab}: no ${src.fileFlag} given, skipped`); continue; }
    const [h, ...rs] = await readTab(src.tab, file);
    const idx = Object.fromEntries(Object.entries(src.cols).map(([from, to]) => [to, h.indexOf(from)]));
    let n = 0;
    for (const r of rs) {
      const row = out[0].map((c) => (idx[c] >= 0 ? (r[idx[c]] ?? "").trim() : ""));
      const key = row.join("\u0000");
      if (row.some((v) => !v) || seen.has(key)) continue;
      seen.add(key); out.push(row); n++;
    }
    console.log(`Read ${n} row(s) from ${src.tab}`);
  }
  values = out;
} else {
  values = await readTab(cfg.tab, FROM_FILE);
}

const [header, ...rows] = values;
const missing = Object.keys(cfg.map).filter((h) => !header.includes(h));
if (missing.length) console.warn(`⚠️  Headers not found in ${cfg.tab} (left empty):`, missing.join(", "));

const getter = (r) => (h) => { const i = header.indexOf(h); return i >= 0 ? (r[i] ?? "").trim() : ""; };
const candidates = rows.filter((r) => cfg.required.every((h) => getter(r)(h))).slice(0, LIMIT);
const label = cfg.required[cfg.required.length - 1];
const nameOf = (r) => getter(r)(label) || getter(r)(cfg.required[0]);

// ── Validate ───────────────────────────────────────────────────────────────
const lookups = {};
if (cfg.validate && SUPABASE_DB_URL) {
  for (const name of cfg.lookups ?? []) {
    const [s, norm] = LOOKUP_SQL[name];
    lookups[name] = new Set(dbQuery(s).map((r) => norm(r.v)));
  }
} else if (cfg.validate) {
  console.warn("⚠️  No SUPABASE_DB_URL: genre/country checks skipped in this dry run.");
}
const rejected = [];
const picked = candidates.filter((r) => {
  const errs = cfg.validate ? cfg.validate(getter(r), lookups) : [];
  if (errs.length) rejected.push([nameOf(r), errs]);
  return !errs.length;
});

// ── Build the upsert ───────────────────────────────────────────────────────
const extra = cfg.extra ?? {};
const cols = [...Object.values(cfg.map).map(([c]) => c), ...Object.keys(extra)];
const rowSql = picked.map((r) => {
  const get = getter(r);
  const v = Object.entries(cfg.map).map(([h, [, t]]) => toSql(get(h), t));
  for (const fn of Object.values(extra)) v.push(fn(get));
  return `(${v.join(", ")})`;
});
const conflictCols = cfg.conflict.split(",").map((c) => c.trim());
const updates = cols.filter((c) => !conflictCols.includes(c) && c !== "id").map((c) => `${c} = excluded.${c}`).join(",\n  ");
const upsert = `insert into ${cfg.table} (${cols.join(", ")}) values\n${rowSql.join(",\n")}\n` +
               `on conflict (${cfg.conflict}) ` + (updates ? `do update set\n  ${updates};\n` : `do nothing;\n`);
// One DO block = one statement (db query runs a single statement) and one transaction.
const body2 = upsert + (cfg.after && picked.length ? cfg.after(picked, getter) : "");
const sql = `do $import$\nbegin\n${body2}end\n$import$;\n`;

console.log(`Prepared ${picked.length} ${NAME} row(s):`);
for (const r of picked) console.log(`  - ${nameOf(r)}`);
if (rejected.length) {
  console.warn(`\n❌ Skipped ${rejected.length} row(s) that break the validation rules:`);
  for (const [n, errs] of rejected) console.warn(`  - ${n}: ${errs.join("; ")}`);
}
// No process.exit() below this point: it can cut off output still being written to a pipe.
if (!picked.length) process.exitCode = rejected.length ? 1 : 0;
else if (DRY_RUN) console.log("\n" + sql);
else await runImport();

async function runImport() {
const dir = mkdtempSync(join(tmpdir(), "mt-import-"));
const file = join(dir, "import.sql");
writeFileSync(file, sql);
try {
  runSupabase(["db", "query", `--remote=${SUPABASE_DB_URL}`, "-f", file, "--yes", "--output-format=json"], { stdio: ["ignore", "pipe", "pipe"] });
  console.log(`✅ Upserted into ${cfg.table}`);

  // Rows whose sheet licensor isn't in public.licensors end up with no licensor.
  const w = cfg.warnUnlinkedLicensor;
  if (w) {
    const sheetLicensor = new Map(picked.map((r) => [getter(r)(w.idHeader), getter(r)(w.licensorHeader)]));
    const unlinked = dbQuery(`select id, ${w.label} as label from ${w.table} where licensor_id is null`)
      .filter((r) => sheetLicensor.get(r.id));
    if (unlinked.length) {
      console.warn(`⚠️  ${unlinked.length} ${NAME} have a licensor in the sheet that isn't in licensors (left unlinked):`);
      for (const r of unlinked) console.warn(`  - ${r.label}  (sheet licensor: "${sheetLicensor.get(r.id)}")`);
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
}
