import { ApiError, authorize, handler, readJson } from "@/lib/api";
import { isUuid } from "@/lib/params";
import { deleteBlock, saveBlock } from "@/lib/protocols";

type Ctx = RouteContext<"/api/schedule/protocols/[channel]/blocks/[id]">;
async function params(ctx: Ctx) {
  const { channel, id } = await ctx.params;
  if (!isUuid(id)) throw new ApiError(404, "No fixed block with this id in this protocol.");
  return { channel, id: id.toLowerCase() };
}

// PATCH /api/schedule/protocols/:channel/blocks/:id { ...fields to change }. "programs" replaces the whole list.
export const PATCH = handler(async (request, ctx: Ctx) => {
  const { by } = await authorize(request);
  const { channel, id } = await params(ctx);
  const data = await saveBlock(channel, id, await readJson(request), by);
  return Response.json({ data });
});

export const DELETE = handler(async (request, ctx: Ctx) => {
  const { by } = await authorize(request);
  const { channel, id } = await params(ctx);
  const b = await deleteBlock(channel, id, by);
  return Response.json({ data: { deleted: b.id, name: b.name } });
});
