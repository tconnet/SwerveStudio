import { Badge } from "./ui";
import { readPipelineFor } from "@/docs/ingest-tracker-merge/prototype/prototype.mjs";

// PROTOTYPE ONLY. What the ingest pipeline knows about a title, from the one-way mirror of the Ingest
// Tracker in prototype_pipeline_state. Read-only: the tracker on the mini stays the place to change it.
// Fails soft: the title page must never break because of the prototype table.

type Failure = { id: string; stage: string | null; message: string | null; occurrences: number; last_seen_at: string | null };
type Pipeline = {
  ingest_id?: string; channel?: string | null; status?: string | null; assignee?: string | null; priority?: string | null;
  task_type?: string | null; program_created?: boolean; updated_in_mt?: boolean;
  frequency_video_id?: string | null; frequency_status?: string | null; frequency_programs?: number; frequency_ad_breaks?: number;
  frequency_available_at?: string | null; frequency_checked_at?: string | null;
  watch?: string; watch_since?: string | null; cue_points?: number[]; duration_min?: number | null; asset_name?: string | null;
  pub_date?: string | null; first_seen_at?: string | null; ingested_at?: string | null; media_expires_at?: string | null;
  tracker_updated_at?: string | null; failures?: Failure[];
};
type Record = { title_id: string; pipeline: Pipeline; reasons: string[]; mirrored_at: string | null };

const CHANNEL: { [id: string]: string } = { swerve: "Swerve Sports Talk", meidas: "The Meidas Touch", huberman: "Huberman Lab", combat: "Swerve Combat" };
const TRACKER_URL = process.env.INGEST_TRACKER_URL || "http://Treys-Mac-mini-M4.local:4321";

const when = (iso?: string | null) => (iso ? iso.replace("T", " ").slice(0, 16) + " UTC" : null);
function msToClock(ms: number) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60, frac = ms % 1000;
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(frac).padStart(3, "0")}`;
}

export async function PipelinePrototypePanel({ titleId }: { titleId: string }) {
  let rec: Record | null = null;
  let problem: string | null = null;
  try {
    rec = (await readPipelineFor(titleId)) as Record | null;
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }

  return (
    <section className="rounded-lg border border-line bg-surface p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Pipeline <span className="font-normal text-muted">(prototype)</span></h2>
        {rec?.pipeline.ingest_id && (
          <a className="text-xs text-muted hover:text-accent" href={`${TRACKER_URL}/#/ingests`} target="_blank" rel="noreferrer">
            {rec.pipeline.ingest_id} in the Ingest Tracker ↗
          </a>
        )}
      </div>
      {problem ? (
        <p className="text-sm text-muted">Pipeline data unavailable: {problem}</p>
      ) : !rec ? (
        <p className="text-sm text-muted">No pipeline record. This title didn&apos;t come through the ingest pipeline, or the mirror hasn&apos;t caught up yet.</p>
      ) : (
        <Body rec={rec} />
      )}
    </section>
  );
}

function Body({ rec }: { rec: Record }) {
  const p = rec.pipeline;
  const failures = p.failures ?? [];
  const cues = p.cue_points ?? [];
  const watchTone = p.watch === "final" || p.watch === "alert" ? "warn" : "neutral";
  return (
    <div className="grid gap-4 text-sm lg:grid-cols-2">
      <dl className="divide-y divide-line">
        <Row label="Status">
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={p.status === "Done" ? "accent" : "neutral"}>{p.status ?? "—"}</Badge>
            {p.priority && <span className="text-muted">{p.priority} priority</span>}
            {p.task_type && <span className="text-muted">· {p.task_type}</span>}
          </span>
        </Row>
        <Row label="Assignee">{p.assignee}</Row>
        <Row label="Channel">{p.channel ? CHANNEL[p.channel] ?? p.channel : null}</Row>
        <Row label="Master Tracker">{p.updated_in_mt ? "Updated" : <Badge tone="warn">Not updated</Badge>}</Row>
        <Row label="Ingest watch">
          {p.watch && p.watch !== "ok" ? (
            <span className="flex flex-wrap items-center gap-2"><Badge tone={watchTone}>{p.watch}</Badge>{p.watch_since && <span className="text-muted">since {when(p.watch_since)}</span>}</span>
          ) : "ok"}
        </Row>
        <Row label="Open failures">
          {failures.length ? (
            <ul className="grid gap-1">
              {failures.map((f) => (
                <li key={f.id} className="flex flex-wrap items-baseline gap-x-2">
                  <Badge tone="warn">{f.stage ?? "?"}</Badge>
                  <span>{f.message}</span>
                  <span className="text-xs text-muted">{f.id}{f.occurrences > 1 ? ` · ×${f.occurrences}` : ""}{f.last_seen_at ? ` · ${when(f.last_seen_at)}` : ""}</span>
                </li>
              ))}
            </ul>
          ) : "none"}
        </Row>
      </dl>
      <dl className="divide-y divide-line">
        <Row label="Frequency">
          {p.frequency_video_id ? (
            <span className="flex flex-wrap items-center gap-2">
              <Badge tone="accent">{p.frequency_programs ? `${p.frequency_programs} program${p.frequency_programs === 1 ? "" : "s"}` : "video"}</Badge>
              {p.frequency_status && <span className="text-muted">{p.frequency_status.toLowerCase()}</span>}
              <span className="font-mono text-xs text-muted">{p.frequency_video_id}</span>
            </span>
          ) : <Badge tone="warn">not in Frequency</Badge>}
        </Row>
        <Row label="Available in Frequency">{when(p.frequency_available_at)}</Row>
        <Row label="Ad breaks">
          {cues.length ? (
            <span className="grid gap-1">
              <span className="font-mono text-xs leading-6">{cues.map((ms) => msToClock(ms)).join(" · ")}</span>
              <span className="text-xs text-muted">{cues.length} cue point{cues.length === 1 ? "" : "s"}, stored in milliseconds{p.frequency_ad_breaks ? `; Frequency has ${p.frequency_ad_breaks}` : ""}</span>
            </span>
          ) : null}
        </Row>
        <Row label="Duration">{p.duration_min != null ? `${p.duration_min} min` : null}</Row>
        <Row label="Published">{(p.pub_date ?? "").slice(0, 10) || null}</Row>
        <Row label="Ingested">{when(p.ingested_at)}</Row>
        <Row label="Source file">{p.asset_name && <code className="text-xs">{p.asset_name}</code>}</Row>
        <Row label="Mirrored">{when(rec.mirrored_at)}</Row>
      </dl>
      {rec.reasons.length > 0 && (
        <p className="text-xs text-muted lg:col-span-2">{rec.reasons.join("; ")}.</p>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  const empty = children === null || children === undefined || children === "" || (Array.isArray(children) && children.length === 0);
  return (
    <div className="py-2 sm:grid sm:grid-cols-3 sm:gap-4">
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 break-words sm:col-span-2 sm:mt-0">{empty ? <span className="text-muted">—</span> : children}</dd>
    </div>
  );
}
