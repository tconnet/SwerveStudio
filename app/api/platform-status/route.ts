import { authorize, handler, readJson } from "@/lib/api";
import { setPlatformStatus, type StatusDetails } from "@/lib/platforms";

// PATCH /api/platform-status  { "platform": "roku", "status": "avails_sent", "title_ids": [...] }
// Sets one platform's status for many titles; "status": null stops tracking. Optional platform_ref, platform_url, live_on,
// removed_on, notes. See docs/API.md.
export const PATCH = handler(async (request) => {
  const { by } = await authorize(request);
  const body = await readJson(request);
  const allowed = new Set(["platform", "status", "title_ids", "platform_ref", "platform_url", "live_on", "removed_on", "notes"]);
  const unknown = Object.keys(body).filter((k) => !allowed.has(k));
  if (unknown.length) return Response.json({ error: "Some fields are invalid.", details: Object.fromEntries(unknown.map((k) => [k, "Unknown field."])) }, { status: 400 });
  if (!Array.isArray(body.title_ids)) return Response.json({ error: "Some fields are invalid.", details: { title_ids: "A list of Title GUIDs." } }, { status: 400 });
  if (!("status" in body)) return Response.json({ error: "Some fields are invalid.", details: { status: "Required: a status code or label, or null." } }, { status: 400 });
  const details: StatusDetails = {};
  for (const k of ["platform_ref", "platform_url", "live_on", "removed_on", "notes"] as const) if (k in body) details[k] = body[k] as string | null;
  const data = await setPlatformStatus({
    titleIds: body.title_ids as string[], platform: body.platform, status: body.status, details,
    by, source: by === "api-key" ? "api" : "app",
  });
  return Response.json({ data });
});
