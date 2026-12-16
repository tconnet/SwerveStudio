import { authorize, handler, readJson } from "@/lib/api";
import { saveBlock } from "@/lib/protocols";

// POST /api/schedule/protocols/:channel/blocks { name, start: "21:00", start_tolerance_min, days, programs: [{type, series}] }
export const POST = handler(async (request, ctx: RouteContext<"/api/schedule/protocols/[channel]/blocks">) => {
  const { by } = await authorize(request);
  const { channel } = await ctx.params;
  const data = await saveBlock(channel, null, await readJson(request), by);
  return Response.json({ data }, { status: 201 });
});
