import "server-only";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { unstable_rethrow } from "next/navigation";
import { getCurrentUser, hasRole } from "./auth";
import { db } from "./db";

// ── Responses ───────────────────────────────────────────────────────────────
export const fail = (status: number, error: string, details?: unknown) =>
  Response.json(details === undefined ? { error } : { error, details }, { status });

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

// Wraps a handler: turns ApiError (and unexpected errors) into JSON responses.
export function handler<C = unknown>(fn: (request: Request, ctx: C) => Promise<Response>) {
  return async (request: Request, ctx: C) => {
    try {
      return await fn(request, ctx);
    } catch (e) {
      unstable_rethrow(e); // Next.js's own signals (e.g. "render this per request") must pass through
      if (e instanceof ApiError) return fail(e.status, e.message, e.details);
      console.error(e);
      return fail(500, "Something went wrong on the server.");
    }
  };
}

// ── Auth ────────────────────────────────────────────────────────────────────
// Two ways in:
// - "Authorization: Bearer <STUDIO_API_KEY>" for scripts and integrations;
// - a signed-in Swerve Studio session with the editor or admin role.
const digest = (s: string) => createHash("sha256").update(s).digest();

// role: the least a signed-in user needs (editor for changes; viewer for read-only endpoints like VOD files).
export async function authorize(request: Request, role: "viewer" | "editor" = "editor"): Promise<{ by: string }> {
  const header = request.headers.get("authorization");
  if (header) {
    const key = process.env.STUDIO_API_KEY;
    const token = header.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    if (!key) throw new ApiError(401, "This server has no API key set (STUDIO_API_KEY).");
    if (!token || !timingSafeEqual(digest(token), digest(key))) throw new ApiError(401, "Invalid API key.");
    return { by: "api-key" };
  }
  const user = await getCurrentUser();
  if (!user) throw new ApiError(401, "Sign in or send an API key (Authorization: Bearer <key>).");
  if (!hasRole(user, role)) throw new ApiError(403, role === "editor" ? "Changing records needs the editor role." : `This needs the ${role} role.`);
  return { by: user.email };
}

// JSON object body. Requiring application/json also blocks cross-site form posts using someone's session.
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    throw new ApiError(415, "Send the body as JSON (Content-Type: application/json).");
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError(400, "The body isn't valid JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "The body must be a JSON object.");
  return body as Record<string, unknown>;
}

// ── Validation ──────────────────────────────────────────────────────────────
type FieldType = "text" | "int" | "number" | "bool" | "date" | "uuid" | "textList";
export type Field = {
  type: FieldType;
  required?: boolean;
  max?: number; // text: max characters
  pattern?: [RegExp, string]; // text / textList items: regex and its description
  oneOf?: readonly string[];
  min?: number; // int / number
  clearAs?: "emptyList"; // textList: what an update stores when cleared (default null). For not-null list columns.
};
export type Spec = Record<string, Field>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isDate(s: string) {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

// Checks the body against the spec. Empty strings and null count as "not given".
// Returns clean values for the given fields only; throws 400 listing every problem.
export function validate(body: Record<string, unknown>, spec: Spec, extra: string[] = []) {
  const errors: Record<string, string> = {};
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(body)) if (!(key in spec) && !extra.includes(key)) errors[key] = "Unknown field.";

  for (const [key, f] of Object.entries(spec)) {
    let v = body[key];
    if (typeof v === "string") v = v.trim();
    if (v === undefined || v === null || v === "") {
      if (f.required) errors[key] = "Required.";
      continue;
    }
    const bad = (msg: string) => (errors[key] = msg);
    switch (f.type) {
      case "text": {
        if (typeof v !== "string") { bad("Must be text."); break; }
        if (f.max && v.length > f.max) { bad(`At most ${f.max} characters (got ${v.length}).`); break; }
        if (f.pattern && !f.pattern[0].test(v)) { bad(`Must be ${f.pattern[1]}.`); break; }
        if (f.oneOf && !f.oneOf.includes(v)) { bad(`Must be one of: ${f.oneOf.join(", ")}.`); break; }
        out[key] = v;
        break;
      }
      case "int":
      case "number": {
        const n = typeof v === "string" ? Number(v) : v;
        if (typeof n !== "number" || !Number.isFinite(n) || (f.type === "int" && !Number.isInteger(n))) {
          bad(f.type === "int" ? "Must be a whole number." : "Must be a number."); break;
        }
        if (f.min !== undefined && n < f.min) { bad(`Must be at least ${f.min}.`); break; }
        out[key] = n;
        break;
      }
      case "bool":
        if (typeof v !== "boolean") { bad("Must be true or false."); break; }
        out[key] = v;
        break;
      case "date":
        if (typeof v !== "string" || !isDate(v)) { bad("Must be a real date as YYYY-MM-DD."); break; }
        out[key] = v;
        break;
      case "uuid":
        if (typeof v !== "string" || !UUID.test(v)) { bad("Must be a GUID (e.g. 3f2b8c1e-...)."); break; }
        out[key] = v.toLowerCase();
        break;
      case "textList": {
        // A JSON array of strings, or one comma-separated string.
        const items = typeof v === "string" ? v.split(",") : Array.isArray(v) ? v : null;
        if (!items || items.some((x) => typeof x !== "string")) { bad("Must be a list of text (array or comma-separated)."); break; }
        const list = (items as string[]).map((x) => x.trim()).filter(Boolean);
        const wrong = f.pattern ? list.filter((x) => !f.pattern![0].test(x)) : [];
        if (wrong.length) { bad(`Each item must be ${f.pattern![1]}; not: ${wrong.join(", ")}.`); break; }
        if (list.length) out[key] = list; // an empty list counts as "not given"
        break;
      }
    }
  }
  return { values: out, errors };
}

export function throwIfErrors(errors: Record<string, string>) {
  if (Object.keys(errors).length) throw new ApiError(400, "Some fields are invalid.", errors);
}

// For updates: only the fields in the body change. Unlike validate(), an empty value ("" or null)
// clears the field (an empty list for list fields), and is an error for required fields.
export function validateUpdate(body: Record<string, unknown>, spec: Spec, extra: string[] = []) {
  const optional = Object.fromEntries(Object.entries(spec).map(([k, f]) => [k, { ...f, required: false }]));
  const { values, errors } = validate(body, optional, extra);
  for (const key of Object.keys(body)) {
    if (!(key in spec) || key in values || key in errors) continue;
    if (spec[key].required) errors[key] = "Required.";
    else values[key] = spec[key].clearAs === "emptyList" ? [] : null;
  }
  return { values, errors };
}

// Fields that can't change once files may exist (asset filename / file path) or that identify the record.
// A locked field may still be sent if its value is unchanged, so a client can send a whole record back.
export const LOCKED_NAMING = "Can't be changed: it's part of the asset filename or file path, so the files in Wasabi would need renaming.";
export const LOCKED_ID = "Can't be changed: it identifies the record.";
export function lockErrors(values: Record<string, unknown>, current: Record<string, unknown>, locked: Record<string, string>) {
  const errors: Record<string, string> = {};
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  for (const [key, why] of Object.entries(locked)) if (key in values && !same(values[key], current[key])) errors[key] = why;
  return errors;
}

export const notFound = (what: string) => new ApiError(404, `No ${what} with this id.`);

// ── Shared rules (same as the database constraints) ─────────────────────────
export const RATINGS = ["G", "PG", "PG13", "TV-G", "TV-PG", "TV-14"] as const;
export const SLING_ID: [RegExp, string] = [/^\d{12}$/, "12 digits"];
export const COUNTRY: [RegExp, string] = [/^[A-Za-z]{2}$/, "a 2-letter ISO country code (e.g. US)"];

// ── Lookups ─────────────────────────────────────────────────────────────────
// Turns errors from Supabase into API errors (duplicates -> 409, rule violations -> 400).
export function dbError(error: { code?: string; message: string; details?: string | null }): never {
  if (error.code === "23505") throw new ApiError(409, "Already exists.", error.details ?? error.message);
  if (error.code === "23514" || error.code === "23503" || error.code === "22P02")
    throw new ApiError(400, "The database rejected a value.", error.message);
  throw new Error(`Database error: ${error.message}`);
}

// Licensor by id, or by `licensor` (name or code, any case). Returns undefined when neither is given.
export async function resolveLicensor(id: unknown, ref: unknown): Promise<string | undefined> {
  if (id) {
    const { data, error } = await db().from("licensors").select("id").eq("id", id as string).is("deleted_at", null).maybeSingle();
    if (error) dbError(error);
    if (!data) throw new ApiError(400, "Some fields are invalid.", { licensor_id: "No licensor with this id." });
    return data.id;
  }
  if (typeof ref !== "string" || !ref.trim()) return undefined;
  const value = ref.trim().toLowerCase();
  const { data, error } = await db().from("licensors").select("id, name, code").is("deleted_at", null);
  if (error) dbError(error);
  const hits = (data ?? []).filter((l) => l.name.toLowerCase() === value || l.code?.toLowerCase() === value);
  if (!hits.length) throw new ApiError(400, "Some fields are invalid.", { licensor: `No licensor named or coded "${ref.trim()}".` });
  if (hits.length > 1) throw new ApiError(400, "Some fields are invalid.", { licensor: `"${ref.trim()}" matches more than one licensor; use licensor_id.` });
  return hits[0].id;
}

export async function checkCountry(code: unknown, field: string) {
  if (typeof code !== "string") return undefined;
  const upper = code.toUpperCase();
  const { data, error } = await db().from("countries").select("code").eq("code", upper).maybeSingle();
  if (error) dbError(error);
  if (!data) throw new ApiError(400, "Some fields are invalid.", { [field]: `"${code}" isn't an ISO country code.` });
  return upper;
}

// Genre names (any case) -> ids, keeping the given order.
export async function resolveGenres(names: unknown): Promise<{ id: number; name: string }[]> {
  if (!Array.isArray(names) || !names.length) return [];
  const { data, error } = await db().from("genres").select("id, name");
  if (error) dbError(error);
  const byName = new Map((data ?? []).map((g) => [String(g.name).toLowerCase(), g]));
  const unknown = (names as string[]).filter((n) => !byName.has(n.toLowerCase()));
  if (unknown.length)
    throw new ApiError(400, "Some fields are invalid.", { genres: `Not Roku genres: ${unknown.join(", ")}.` });
  const seen = new Set<number>();
  return (names as string[]).map((n) => byName.get(n.toLowerCase())!).filter((g) => !seen.has(g.id) && seen.add(g.id));
}

// Inserts the link rows for genres; if that fails, removes the just-created record so nothing is half-saved.
export async function saveGenres(linkTable: string, fk: string, ownerTable: string, ownerId: string, genres: { id: number }[]) {
  if (!genres.length) return;
  const { error } = await db().from(linkTable).insert(genres.map((g, i) => ({ [fk]: ownerId, genre_id: g.id, position: i })));
  if (error) {
    await db().from(ownerTable).delete().eq("id", ownerId);
    dbError(error);
  }
}

// Replaces a record's genres (on update). The genres were checked already, so the insert shouldn't fail.
export async function replaceGenres(linkTable: string, fk: string, ownerId: string, genres: { id: number }[]) {
  const del = await db().from(linkTable).delete().eq(fk, ownerId);
  if (del.error) dbError(del.error);
  if (!genres.length) return;
  const { error } = await db().from(linkTable).insert(genres.map((g, i) => ({ [fk]: ownerId, genre_id: g.id, position: i })));
  if (error) dbError(error);
}

// A record's genre names, in order.
export async function genreNames(linkTable: string, fk: string, ownerId: string): Promise<string[]> {
  const { data, error } = await db().from(linkTable).select("position, genre:genres(name)").eq(fk, ownerId).order("position");
  if (error) dbError(error);
  return ((data ?? []) as unknown as { genre: { name: string } | null }[]).map((g) => g.genre?.name ?? "").filter(Boolean);
}

// Soft delete: hides the row (deleted_at) instead of removing it. 404 if it's missing or already deleted.
export async function softDelete(table: string, what: string, id: string, by: string) {
  const { data, error } = await db().from(table)
    .update({ deleted_at: new Date().toISOString(), deleted_by: by })
    .eq("id", id).is("deleted_at", null).select("id, deleted_at, deleted_by").maybeSingle();
  if (error) dbError(error);
  if (!data) throw notFound(what);
  return data as { id: string; deleted_at: string; deleted_by: string };
}

// Counts rows that still point at a record, to refuse deleting something in use.
export async function countActive(table: string, fk: string, id: string) {
  const { count, error } = await db().from(table).select("id", { head: true, count: "exact" }).eq(fk, id).is("deleted_at", null);
  if (error) dbError(error);
  return count ?? 0;
}

// Whether any title (active, deleted or archived) points at a record: then files may exist.
export async function hasAnyTitles(fk: "series_id" | "licensor_id", id: string) {
  const counts = await Promise.all(
    ["titles", "archived_titles"].map((t) => db().from(t).select("id", { head: true, count: "exact" }).eq(fk, id)),
  );
  for (const r of counts) if (r.error) dbError(r.error);
  return counts.some((r) => (r.count ?? 0) > 0);
}

// A random 12-digit Sling ID not used by any title, archived title or series.
export async function newSlingId(): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = String(randomInt(100_000, 1_000_000)) + String(randomInt(0, 1_000_000)).padStart(6, "0");
    const taken = await Promise.all(
      ["titles", "archived_titles", "series"].map((t) => db().from(t).select("sling_id", { head: true, count: "exact" }).eq("sling_id", id)),
    );
    for (const r of taken) if (r.error) dbError(r.error);
    if (taken.every((r) => !r.count)) return id;
  }
  throw new Error("Couldn't find an unused Sling ID.");
}
