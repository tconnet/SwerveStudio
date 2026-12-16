import { Suspense } from "react";
import { HideOnIngest } from "@/components/HideOnIngest";
import { IngestButton } from "@/components/IngestButton";
import { QcProgramsButton } from "@/components/QcProgramsButton";
import { TrackerTabs, TrackerTabsFallback } from "@/components/Nav";

// Titles Tracker: Titles, Series, Licensors and Archived share these tabs, plus QC programs and Ingest (not shown on the Ingest pages).
export default function TrackerLayout({ children }: LayoutProps<"/titles-tracker">) {
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Titles Tracker</h1>
        <Suspense fallback={null}>
          <HideOnIngest>
            <div className="flex max-w-full flex-wrap items-center gap-2">
              <Suspense fallback={<TrackerTabsFallback />}>
                <TrackerTabs />
              </Suspense>
              <Suspense fallback={null}>
                <QcProgramsButton />
              </Suspense>
              <Suspense fallback={null}>
                <IngestButton />
              </Suspense>
            </div>
          </HideOnIngest>
        </Suspense>
      </div>
      {children}
    </>
  );
}
