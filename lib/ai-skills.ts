import "server-only";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

// AI skills: SKILL.md files in ai-skills/<slug>/SKILL.md (in the repo, shipped with the app; see
// outputFileTracingIncludes in next.config.ts). Each starts with front matter (name, description) like a
// Claude skill. Shown on /ai-skills and downloadable from /api/ai-skills/:slug.

const DIR = path.join(process.cwd(), "ai-skills");
const SLUG = /^[a-z0-9-]+$/;

export type AiSkill = { slug: string; name: string; description: string; body: string; raw: string };

function parse(slug: string, raw: string): AiSkill {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?/);
  const meta: Record<string, string> = {};
  if (m) for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { slug, name: meta.name || slug, description: meta.description || "", body: m ? raw.slice(m[0].length) : raw, raw };
}

export async function getSkill(slug: string): Promise<AiSkill | null> {
  if (!SLUG.test(slug)) return null;
  try {
    return parse(slug, await readFile(path.join(DIR, slug, "SKILL.md"), "utf8"));
  } catch {
    return null;
  }
}

export async function listSkills(): Promise<AiSkill[]> {
  let dirs: string[] = [];
  try {
    dirs = (await readdir(DIR, { withFileTypes: true })).filter((d) => d.isDirectory() && SLUG.test(d.name)).map((d) => d.name);
  } catch {
    return [];
  }
  const skills = await Promise.all(dirs.map(getSkill));
  return skills.filter((s): s is AiSkill => !!s).sort((a, b) => a.name.localeCompare(b.name));
}
