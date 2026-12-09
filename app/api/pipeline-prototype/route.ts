import { connection } from "next/server";
import { authorize, handler } from "@/lib/api";
import { readView } from "@/docs/ingest-tracker-merge/prototype/prototype.mjs";

// PROTOTYPE ONLY. GET /api/pipeline-prototype: the combined pipeline + Studio view as JSON.
// A thin wrapper; the logic lives in docs/ingest-tracker-merge/prototype/prototype.mjs.
export const GET = handler(async (request) => {
  await connection(); // per request (auth), never prerendered
  await authorize(request, "viewer");
  return Response.json({ data: await readView() });
});
