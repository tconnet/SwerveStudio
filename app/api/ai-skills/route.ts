import { connection } from "next/server";
import { authorize, handler } from "@/lib/api";
import { listSkills } from "@/lib/ai-skills";

// GET /api/ai-skills: the AI skills (SKILL.md documents) anyone can download. See docs/API.md.
export const GET = handler(async (request) => {
  await connection();
  await authorize(request, "viewer");
  const skills = await listSkills();
  return Response.json({
    data: skills.map((s) => ({ slug: s.slug, name: s.name, description: s.description, url: `/api/ai-skills/${s.slug}` })),
  });
});
