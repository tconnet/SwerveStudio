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
      <PageHeader title="Pipeline (prototype)" subtitle="Disposable prototype: ingest ledger mirrored into Studio. Not the design." />
      <Suspense fallback={<TableSkeleton />}>
        <Rows />
      </Suspense>
    </>
  );
}

type Row = {
  title_id: string;
  stage: string | null;
  studio: { title: string; type?: string | null } | null;
  licensor: { name: string; resolved: boolean } | null;
};

async function Rows() {
  await requireUser();
  const rows = (await readView()) as Row[];
  if (!rows.length) return <p className="text-sm text-muted">No pipeline rows.</p>;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left">
          <th className="py-2 pr-4">Title GUID</th>
          <th className="py-2 pr-4">Stage</th>
          <th className="py-2 pr-4">Studio title</th>
          <th className="py-2 pr-4">Licensor</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.title_id} className="border-t border-border">
            <td className="py-2 pr-4 font-mono text-xs">{r.title_id}</td>
            <td className="py-2 pr-4">{r.stage ?? "—"}</td>
            <td className="py-2 pr-4">{r.studio?.title ?? <span className="text-muted">not in Studio</span>}</td>
            <td className="py-2 pr-4">
              {r.licensor?.name ?? "—"}
              {r.licensor && !r.licensor.resolved && <span className="ml-2 text-xs text-amber-600">unresolved</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
