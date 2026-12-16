import { connection } from "next/server";
import { ApiError, authorize, handler, readJson } from "@/lib/api";
import { createProtocol, getProtocol, protocolDocument, updateSettings } from "@/lib/protocols";

type Ctx = RouteContext<"/api/schedule/protocols/[channel]">;

// GET /api/schedule/protocols/:channel: the channel's whole programming protocol, as the nightly schedule task
// reads it. :channel = the Schedule name (don-lemon) or the Frequency channel id (1741). See docs/API.md.
export const GET = handler(async (request, ctx: Ctx) => {
  await connection();
  await authorize(request, "viewer");
  const { channel } = await ctx.params;
  const r = await getProtocol(channel);
  if (!r.protocol) throw new ApiError(404, `${r.channel.name} has no programming protocol yet.`);
  return Response.json({ data: protocolDocument(r.channel, r.protocol) }, { headers: { "cache-control": "no-store" } });
});

// POST /api/schedule/protocols/:channel: start an empty protocol for a channel that has none.
export const POST = handler(async (request, ctx: Ctx) => {
  const { by } = await authorize(request);
  const { channel } = await ctx.params;
  await createProtocol(channel, by);
  const r = await getProtocol(channel);
  return Response.json({ data: protocolDocument(r.channel, r.protocol!) }, { status: 201 });
});

// PATCH /api/schedule/protocols/:channel { ...settings to change }
export const PATCH = handler(async (request, ctx: Ctx) => {
  const { by } = await authorize(request);
  const { channel } = await ctx.params;
  await updateSettings(channel, await readJson(request), by);
  const r = await getProtocol(channel);
  return Response.json({ data: protocolDocument(r.channel, r.protocol!) });
});
