import { authorize, handler, readJson } from "@/lib/api";
import { deleteSeries, updateSeries } from "@/lib/protocols";

type Ctx = RouteContext<"/api/schedule/protocols/[channel]/series/[series]">;

// PATCH /api/schedule/protocols/:channel/series/:series { ...fields to change }. :series = its key (hot-topics) or id.
// Used by the 30-minute task ("now_inside") and the weekly review (last_week_*, rel_perf, suggested_target, ...).
export const PATCH = handler(async (request, ctx: Ctx) => {
  const { by } = await authorize(request);
  const { channel, series } = await ctx.params;
  const data = await updateSeries(channel, series, await readJson(request), by);
  return Response.json({ data });
});

// DELETE /api/schedule/protocols/:channel/series/:series: refused while a fixed block uses it.
export const DELETE = handler(async (request, ctx: Ctx) => {
  const { by } = await authorize(request);
  const { channel, series } = await ctx.params;
  await deleteSeries(channel, series, by);
  return Response.json({ data: { deleted: series } });
});
