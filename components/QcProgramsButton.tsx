import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { countQcPrograms } from "@/lib/qc-programs";

// "QC programs" next to the Titles Tracker tabs, with how many Frequency programs are waiting for QC.
// Reads the session, so it must be rendered inside <Suspense>.
export async function QcProgramsButton() {
  const user = await getCurrentUser();
  if (!user) return null;
  const n = await countQcPrograms();
  return (
    <Link
      href="/titles-tracker/qc"
      className="inline-flex items-center gap-2 rounded-lg border border-line px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors hover:border-accent hover:text-accent"
    >
      QC programs
      {n > 0 && <span className="rounded-full bg-accent px-1.5 py-px text-xs font-semibold text-white tabular-nums">{n}</span>}
    </Link>
  );
}
