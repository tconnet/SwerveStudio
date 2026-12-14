import "server-only";
import sharp from "sharp";
import { ApiError } from "./api";
import { copy, head, list, move, read, remove, wasabiConfigured, write, type WasabiObject } from "./wasabi";

// Before a title is added, its files must be in Wasabi:
// - video, captions and thumbnail at <file path><asset filename>.mp4 / .srt / .jpg. When they're elsewhere in the
//   licensor's folder, or under the original filename, they're moved there (a .png/.jpeg thumbnail becomes .jpg).
// - textless and vertical art (usually shared by the series) under their own filename, anywhere in the licensor's
//   folder. They're never moved, since other episodes use the same file.
// Nothing is moved unless every file is found; otherwise the title is rejected with what's missing.
//
// The search covers the licensor's top folder (the first part of the file path), not the whole bucket: listing the
// whole bucket takes minutes.

type Kind = "video" | "captions" | "thumbnail";
const EXT: Record<Kind, string> = { video: ".mp4", captions: ".srt", thumbnail: ".jpg" };
const ACCEPTED: Record<Kind, string[]> = { video: [".mp4"], captions: [".srt"], thumbnail: [".jpg", ".jpeg", ".png"] };
const ORIGINAL_FIELD: Record<Kind, string> = { video: "original_video_filename", captions: "original_captions_filename", thumbnail: "original_art_filename" };
const LABEL: Record<Kind, string> = { video: "Video", captions: "Captions", thumbnail: "Thumbnail" };

export type AssetInput = {
  file_path: string; asset_filename: string;
  original_video_filename?: string | null; original_captions_filename?: string | null; original_art_filename?: string | null;
  textless_art_filename?: string | null; vertical_art_filename?: string | null;
  // PROTOTYPE (design README §7): the ingest pipeline's own Wasabi keys for a title's files. They live under
  // YouTube-ID keys that must never move, so Studio copies them into its path and keeps the originals.
  source_files?: { video?: string | null; captions?: string | null; thumbnail?: string | null } | null;
};

type Step = { kind: Kind; from: WasabiObject; to: string; convert: boolean; keep?: boolean };

const basename = (key: string) => key.slice(key.lastIndexOf("/") + 1);
const extOf = (name: string) => (/\.[a-z0-9]{2,4}$/i.exec(name)?.[0] ?? "").toLowerCase();
const folderOf = (key: string) => key.slice(0, key.lastIndexOf("/") + 1).replace(/\/{2,}/g, "/");
const list3 = (keys: string[]) => keys.slice(0, 3).join(", ") + (keys.length > 3 ? ` and ${keys.length - 3} more` : "");

// Filenames that count as this file: the asset filename with an accepted extension, then the original filename
// (as given, or with each accepted extension when it has none).
function candidates(kind: Kind, asset: string, original?: string | null): string[] {
  const out = ACCEPTED[kind].map((e) => asset + e);
  const o = original?.trim();
  if (o) out.push(...(extOf(o) ? [o] : ACCEPTED[kind].map((e) => o + e)));
  return [...new Set(out)];
}

// moves: what run() will do. art: textless/vertical filenames to save instead of the given ones, when Wasabi
// has them with different capitalization.
export type AssetPlan = {
  moves: { from: string; to: string }[];
  art: Partial<Record<"textless_art_filename" | "vertical_art_filename", string>>;
  run: () => Promise<void>;
};

export async function prepareTitleAssets(t: AssetInput): Promise<AssetPlan> {
  if (!wasabiConfigured()) throw new ApiError(503, "Wasabi isn't set up on this server (WASABI_ACCESS_KEY_ID, WASABI_SECRET_ACCESS_KEY).");
  const path = t.file_path.replace(/^\/+/, "").replace(/\/*$/, "/");
  const top = path.split("/")[0] + "/";
  const errors: Record<string, string> = {};
  const steps: Step[] = [];

  const { objects, truncated } = await list(top);
  const byName = new Map<string, WasabiObject[]>(), byLower = new Map<string, WasabiObject[]>();
  for (const o of objects) {
    const n = basename(o.key);
    byName.set(n, [...(byName.get(n) ?? []), o]);
    byLower.set(n.toLowerCase(), [...(byLower.get(n.toLowerCase()) ?? []), o]);
  }
  // Files with this name, matching the capitalization exactly when possible.
  const lookup = (name: string) => byName.get(name) ?? byLower.get(name.toLowerCase()) ?? [];
  const art: AssetPlan["art"] = {};
  const where = `in Wasabi under ${top}${truncated ? " (only the first 50,000 files were searched)" : ""}`;

  for (const kind of ["video", "captions", "thumbnail"] as Kind[]) {
    const target = path + t.asset_filename + EXT[kind];
    if (byName.get(basename(target))?.some((o) => o.key === target) || (await head(target)) !== null) continue;

    // A pipeline title: its file is wherever the pipeline put it. Copy it into place; the original stays.
    const source = t.source_files?.[kind]?.trim();
    if (source) {
      const ext = extOf(source);
      if (!ACCEPTED[kind].includes(ext)) { errors[ORIGINAL_FIELD[kind]] = `${LABEL[kind]} ${source} is ${ext || "without an extension"}; it needs to be ${ACCEPTED[kind].join(" or ")}.`; continue; }
      const size = await head(source);
      if (size === null) { errors[ORIGINAL_FIELD[kind]] = `${LABEL[kind]} ${source} isn't in Wasabi.`; continue; }
      steps.push({ kind, from: { key: source, size }, to: target, convert: false, keep: true });
      continue;
    }

    const names = candidates(kind, t.asset_filename, t[ORIGINAL_FIELD[kind] as keyof AssetInput] as string | null | undefined);
    let found: WasabiObject | null = null;
    let problem: string | null = null;
    for (const name of names) {
      const hits = lookup(name);
      if (!hits.length) continue;
      // Prefer a copy in the title's own folder (also catches "folder//name" keys); otherwise it must be unique.
      const inFolder = hits.filter((h) => folderOf(h.key) === path);
      if (inFolder.length === 1 || hits.length === 1) { found = inFolder[0] ?? hits[0]; break; }
      problem = `${LABEL[kind]} "${name}" is in several places (${list3(hits.map((h) => h.key))}); keep only one.`;
      break;
    }
    if (found) {
      const ext = extOf(found.key);
      if (!ACCEPTED[kind].includes(ext))
        errors[ORIGINAL_FIELD[kind]] = `${LABEL[kind]} ${found.key} is ${ext || "without an extension"}; it needs to be ${ACCEPTED[kind].join(" or ")}.`;
      else steps.push({ kind, from: found, to: target, convert: kind === "thumbnail" && ext === ".png" });
    } else {
      errors[ORIGINAL_FIELD[kind]] = problem ?? `${LABEL[kind]} not found ${where}. Looked for ${names.join(", ")}.`;
    }
  }

  for (const field of ["textless_art_filename", "vertical_art_filename"] as const) {
    const name = t[field]?.trim();
    const label = field === "textless_art_filename" ? "Textless art" : "Vertical art";
    // Pipeline titles carry one 16x9 artwork; the series' textless and vertical art are filled in later.
    if (!name && t.source_files) continue;
    if (!name) errors[field] = `${label} filename is required (or set it on the series).`;
    else if (!byName.has(name) && (await head(path + name)) === null) {
      const real = [...new Set(lookup(name).map((o) => basename(o.key)))];
      if (real.length === 1) art[field] = real[0];
      else errors[field] = `${label} "${name}" not found ${where}.`;
    }
  }

  if (Object.keys(errors).length) throw new ApiError(400, "Some of the title's files aren't in Wasabi.", errors);

  // run() does the moves; call it right before saving the title.
  return { moves: steps.map((s) => ({ from: s.from.key, to: s.to })), art, run: async () => {
    for (const s of steps) {
      if (s.convert) {
        const jpg = await sharp(await read(s.from.key)).flatten({ background: "#ffffff" }).jpeg({ quality: 92 }).toBuffer();
        await write(s.to, jpg, "image/jpeg");
        await remove(s.from.key);
      } else if (s.keep) {
        await copy(s.from, s.to);
      } else {
        await move(s.from, s.to);
      }
    }
  } };
}
