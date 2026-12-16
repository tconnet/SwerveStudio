import type { Metadata } from "next";
import { Suspense } from "react";
import { ValidateProgram } from "@/components/ValidateProgram";
import { Empty, TableSkeleton, seasonEpisode } from "@/components/ui";
import { hasRole, requireUser } from "@/lib/auth";
import { listQcPrograms } from "@/lib/qc-programs";

export const metadata: Metadata = { title: "QC programs" };

// QC programs: every title whose Frequency program was created ("Program created") and still needs an operator to
// check it. Validating sets "Program validated" and takes it off this list.
export default function QcProgramsPage() {
  return (
    <>
      <div className="mb-4">
        <h2 className="text-lg font-semibold">QC programs</h2>
        <p className="text-sm text-muted">
          Frequency programs created and waiting for QC, newest release first. Open a program in Frequency from its title, check it, then validate it here. To change its ad breaks, type the new timecodes (HH:MM:SS;FF, comma separated) before validating; they replace the title&apos;s ad breaks in Swerve Studio.
        </p>
      </div>
      <Suspense fallback={<TableSkeleton rows={8} />}>
        <QcList />
      </Suspense>
    </>
  );
}

async function QcList() {
  const user = await requireUser();
  const editable = hasRole(user, "editor");
  const rows = await listQcPrograms();
  if (!rows.length) return <Empty>No programs waiting for QC.</Empty>;
  const th = "px-3 py-2 text-left text-xs font-medium text-muted";
  const td = "px-3 py-2 align-middle";
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <p className="border-b border-line px-3 py-2 text-xs text-muted">{rows.length} program{rows.length === 1 ? "" : "s"} waiting for QC</p>
      <table className="w-full min-w-[900px] text-sm">
        <thead className="border-b border-line">
          <tr>
            <th className={th}>Title</th><th className={th}>Series</th><th className={th}>Release date</th>
            <th className={th}>Ad breaks</th><th className={th}>New ad breaks</th><th className={th} />
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => {
            const formId = `qc-${r.id}`;
            return (
              <tr key={r.id}>
                <td className={td}>
                  {r.program_url ? (
                    <a href={r.program_url} target="_blank" rel="noreferrer" className="font-medium hover:text-accent" title="Open the program in Frequency Studio">
                      {r.title} <span aria-hidden className="text-xs text-muted">↗</span>
                    </a>
                  ) : (
                    <span className="font-medium">{r.title}</span>
                  )}
                </td>
                <td className={`${td} text-muted`}>
                  {r.series ?? "—"}{r.series && (r.season != null || r.episode != null) ? ` · ${seasonEpisode(r.season, r.episode)}` : ""}
                </td>
                <td className={`${td} whitespace-nowrap tabular-nums text-muted`}>{r.release_date?.slice(0, 10) ?? "—"}</td>
                <td className={`${td} font-mono text-xs tabular-nums text-muted`}>
                  {r.ad_breaks.length ? r.ad_breaks.map((t) => <div key={t}>{t}</div>) : "—"}
                </td>
                <td className={td}>
                  {editable ? (
                    <textarea
                      name="ad_breaks" form={formId} rows={2} placeholder="HH:MM:SS;FF, …"
                      aria-label={`New ad breaks for ${r.title}`}
                      className="w-44 rounded-md border border-line bg-background px-2 py-1 font-mono text-xs"
                    />
                  ) : null}
                </td>
                <td className={`${td} text-right`}>{editable ? <ValidateProgram titleId={r.id} formId={formId} /> : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
