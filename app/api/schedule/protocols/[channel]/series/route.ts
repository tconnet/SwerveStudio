import { authorize, handler, readJson } from "@/lib/api";
import { addSeries } from "@/lib/protocols";

// POST /api/schedule/protocols/:channel/series { key, name, target, ... }: add a series to the protocol.
export const POST = handler(async (request, ctx: RouteContext<"/api/schedule/protocols/[channel]/series">) => {
  const { by } = await authorize(request);
  const { channel } = await ctx.params;
  const data = await addSeries(channel, await readJson(request), by);
  return Response.json({ data }, { status: 201 });
});
