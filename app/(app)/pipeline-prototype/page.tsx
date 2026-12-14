import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader, TableSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { readView } from "@/docs/ingest-tracker-merge/prototype/prototype.mjs";

export const metadata: Metadata = { title: "Pipeline (prototype)" };

// PROTOTYPE ONLY. The combined pipeline + Studio view. The path is provisional: the real name for
// the tracker's pages is an open design decision, and "Ingest" is already Studio's title-creation form.
export default function PipelinePrototypePage() {
  return (
    <>
      <PageHeader
        title="Pipeline (prototype)"
        subtitle="Disposable prototype: every Ingest Tracker item, mirrored one way into Studio and joined to its Studio title. Not the design."
      />
      <Suspense fallback={<TableSkeleton />}>
        <Rows />
      </Suspense>
    </>
  );
}

type Row = {
  title_id: string;
  stage: string | null;
  studio: { title: string; type?: string | null; season_number?: number | null; episode_number?: number | null } | null;
  licensor: { name: string; resolved: boolean } | null;
  reasons?: string[];
  pipeline?: {
    source?: string; channel?: string | null; title?: string | null; series?: string | null;
    assignee?: string | null; priority?: string | null; program_created?: boolean; frequency_video?: boolean; watch?: string;
  } | null;
};

const CHANNEL: Record<string, string> = { swerve: "SST", meidas: "MT", huberman: "HL", combat: "SC" };

async function Rows() {
  await requireUser();
  const rows = (await readView()) as Row[];
  if (!rows.length) return <p className="text-sm text-muted">No pipeline rows.</p>;

  const inStudio = rows.filter((r) => r.studio).length;
  const licensed = rows.filter((r) => r.studio && r.licensor?.resolved).length;
  const inFrequency = rows.filter((r) => r.pipeline?.frequency_video).length;
  const reasonCounts = new Map<string, number>();
  for (const r of rows) for (const why of r.reasons ?? []) {
    const key = why.replace(/^\d+ ad breaks/, "N ad breaks");
    reasonCounts.set(key, (reasonCounts.get(key) ?? 0) + 1);
  }
  // Rows with something to fix first, then the rest.
  const sorted = [...rows].sort((a, b) => Number(!!b.reasons?.length) - Number(!!a.reasons?.length));

  return (
    <>
      <div className="mb-6 grid gap-3 sm:grid-cols-4">
        <Stat label="Pipeline items" value={rows.length} />
        <Stat label="With a Studio title" value={inStudio} of={rows.length} />
        <Stat label="Licensor resolved in Studio" value={licensed} of={rows.length} />
        <Stat label="In Frequency" value={inFrequency} of={rows.length} />
      </div>
      {reasonCounts.size > 0 && (
        <div className="mb-6 text-sm">
          <h2 className="mb-2 font-medium">Why rows aren&apos;t fully in Studio</h2>
          <ul className="list-disc pl-5">
            {[...reasonCounts].sort((a, b) => b[1] - a[1]).map(([why, n]) => (
              <li key={why}>{n.toLocaleString()} × {why}</li>
            ))}
          </ul>
        </div>
      )}
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left">
            <th className="py-2 pr-4">Title GUID</th>
            <th className="py-2 pr-4">Ch</th>
            <th className="py-2 pr-4">Stage</th>
            <th className="py-2 pr-4">Studio title</th>
            <th className="py-2 pr-4">Licensor</th>
            <th className="py-2 pr-4">Frequency</th>
            <th className="py-2 pr-4">Not fully in Studio because</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.title_id} className="border-t border-border align-top">
              <td className="py-2 pr-4 font-mono text-xs">{r.title_id}</td>
              <td className="py-2 pr-4">{CHANNEL[r.pipeline?.channel ?? ""] ?? "—"}</td>
              <td className="py-2 pr-4">
                {r.stage ?? "—"}
                {r.pipeline?.watch && r.pipeline.watch !== "ok" && <span className="ml-2 text-xs text-red-600">{r.pipeline.watch}</span>}
                {r.pipeline?.assignee && <div className="text-xs text-muted">{r.pipeline.assignee}</div>}
              </td>
              <td className="py-2 pr-4">
                {r.studio?.title ?? <span className="text-muted">not in Studio{r.pipeline?.title ? ` (tracker: ${r.pipeline.title})` : ""}</span>}
              </td>
              <td className="py-2 pr-4">
                {r.licensor?.name || "—"}
                {r.licensor && !r.licensor.resolved && <span className="ml-2 text-xs text-amber-600">unresolved</span>}
              </td>
              <td className="py-2 pr-4">{r.pipeline?.source === "tracker" ? (r.pipeline.frequency_video ? (r.pipeline.program_created ? "program" : "video") : "—") : ""}</td>
              <td className="py-2 pr-4 text-xs">{(r.reasons ?? []).join("; ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Stat({ label, value, of }: { label: string; value: number; of?: number }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="text-xl font-semibold">
        {value.toLocaleString()}
        {of ? <span className="ml-1 text-sm font-normal text-muted">/ {of.toLocaleString()} ({Math.round((100 * value) / of)}%)</span> : null}
      </div>
    </div>
  );
}
