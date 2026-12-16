import { connection } from "next/server";
import { ApiError, authorize, handler } from "@/lib/api";
import { getSkill } from "@/lib/ai-skills";

type Ctx = RouteContext<"/api/ai-skills/[slug]">;

// GET /api/ai-skills/:slug: the skill's SKILL.md as Markdown. ?download=1 saves it as a file.
export const GET = handler(async (request, ctx: Ctx) => {
  await connection();
  await authorize(request, "viewer");
  const { slug } = await ctx.params;
  const skill = await getSkill(slug);
  if (!skill) throw new ApiError(404, `No AI skill "${slug}".`);
  const headers: Record<string, string> = { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store" };
  if (new URL(request.url).searchParams.has("download")) headers["content-disposition"] = `attachment; filename="${skill.slug}-SKILL.md"`;
  return new Response(skill.raw, { headers });
});
