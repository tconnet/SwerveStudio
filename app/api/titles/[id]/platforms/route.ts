import { connection } from "next/server";
import { ApiError, authorize, handler } from "@/lib/api";
import { isUuid } from "@/lib/params";
import { getTitlePlatforms } from "@/lib/platforms";

// GET /api/titles/:id/platforms: the title's status on every platform, plus the change history.
export const GET = handler<RouteContext<"/api/titles/[id]/platforms">>(async (request, ctx) => {
  await connection();
  await authorize(request, "viewer");
  const { id } = await ctx.params;
  if (!isUuid(id)) throw new ApiError(404, "No title with this id.");
  const { platforms, history } = await getTitlePlatforms(id.toLowerCase());
  return Response.json({
    data: {
      platforms: platforms.map((p) => ({
        platform: p.platform.slug, name: p.platform.name, status: p.status?.code ?? null, status_label: p.status?.label ?? null,
        platform_ref: p.platform_ref, platform_url: p.platform_url, live_on: p.live_on, removed_on: p.removed_on, notes: p.notes,
        updated_at: p.updated_at, updated_by: p.updated_by, updated_source: p.updated_source,
      })),
      history,
    },
  });
});
