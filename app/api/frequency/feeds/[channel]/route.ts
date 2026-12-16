import { connection } from "next/server";
import { ApiError, authorize, handler } from "@/lib/api";
import { buildFeed, getChannel, publishFeed } from "@/lib/frequency-feeds";

// :channel is the channel id (see GET /api/frequency/feeds).
// GET  /api/frequency/feeds/:channel   the feed's XML as it would be published now (nothing is uploaded).
// POST /api/frequency/feeds/:channel   build and upload it to S3; returns the item count and any titles left out.
export const maxDuration = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function channelFrom(ctx: RouteContext<"/api/frequency/feeds/[channel]">) {
  const id = (await ctx.params).channel;
  const ch = UUID.test(id) ? await getChannel(id.toLowerCase()) : null;
  if (!ch) throw new ApiError(404, "No channel with this id. See GET /api/frequency/feeds.");
  if (!ch.feed_enabled) throw new ApiError(409, `${ch.name}'s MRSS feed isn't run by Swerve Studio.`);
  return ch;
}

export const GET = handler<RouteContext<"/api/frequency/feeds/[channel]">>(async (request, ctx) => {
  await connection();
  await authorize(request, "viewer");
  const { xml, problems } = await buildFeed(await channelFrom(ctx));
  return new Response(xml, {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8", "X-Feed-Problems": String(problems.length) },
  });
});

export const POST = handler<RouteContext<"/api/frequency/feeds/[channel]">>(async (request, ctx) => {
  await authorize(request);
  return Response.json({ data: await publishFeed(await channelFrom(ctx)) });
});
