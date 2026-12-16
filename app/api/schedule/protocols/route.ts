import { connection } from "next/server";
import { authorize, dbError, handler } from "@/lib/api";
import { db } from "@/lib/db";
import { CHANNELS } from "@/lib/schedule-time";

// GET /api/schedule/protocols: the channels that have a programming protocol. See docs/API.md.
export const GET = handler(async (request) => {
  await connection(); // per request (auth), never prerendered
  await authorize(request, "viewer");
  const { data, error } = await db().from("programming_protocols")
    .select("active, updated_at, updated_by, channel:channels (name, frequency_channel_id)");
  if (error) dbError(error);
  const rows = (data ?? []).map((r) => {
    const c = r.channel as unknown as { name: string; frequency_channel_id: number };
    const slug = Object.values(CHANNELS).find((x) => x.frequencyId === c.frequency_channel_id)?.slug ?? null;
    return { channel: c.name, frequency_channel_id: c.frequency_channel_id, schedule_slug: slug, active: r.active, updated_at: r.updated_at, updated_by: r.updated_by,
      url: `/api/schedule/protocols/${slug ?? c.frequency_channel_id}` };
  }).sort((a, b) => a.channel.localeCompare(b.channel));
  return Response.json({ data: rows });
});
