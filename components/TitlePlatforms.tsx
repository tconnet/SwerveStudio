import { getCurrentUser, hasRole } from "@/lib/auth";
import { getTitleFeed } from "@/lib/frequency-feeds";
import { getTitlePlatforms, listPlatforms, type TitlePlatform } from "@/lib/platforms";
import { SendToFrequency } from "./SendToFrequency";
import { ValidateProgram } from "./ValidateProgram";
import { PlatformRow } from "./PlatformRow";

// "Platforms" section on a title's page: status on every platform (editable by editors) and the change history.
// Reads the session and data, so render it inside <Suspense>.
export async function TitlePlatforms({ titleId, licensorId }: { titleId: string; licensorId: string | null }) {
  const [user, data, platforms, feed] = await Promise.all([getCurrentUser(), getTitlePlatforms(titleId), listPlatforms(), getTitleFeed(titleId, licensorId)]);
  const editable = !!user && hasRole(user, "editor");
  const statuses = new Map(platforms.map((p) => [p.slug, p.statuses.map((s) => ({ code: s.code, label: s.label }))]));
  return (
    <PlatformsBox>
      <FeedLine feed={feed} titleId={titleId} editable={editable} />
      <ProgramLine row={data.platforms.find((p) => p.platform.slug === "frequency")} titleId={titleId} editable={editable} />
      <div className="space-y-1.5">
        <div className="hidden grid-cols-[8rem_12rem_1fr_7.5rem_7.5rem_auto] gap-2 px-1 text-xs text-muted lg:grid">
          <span>Platform</span><span>Status</span><span>Platform ID · notes</span><span>Live on</span><span>Removed on</span><span />
        </div>
        {data.platforms.map((p) => (
          <PlatformRow
            key={p.platform.slug}
            titleId={titleId}
            row={{
              slug: p.platform.slug, name: p.platform.name, status: p.status?.code ?? "", statusLabel: p.status?.label ?? null,
              platform_ref: p.platform_ref ?? "", live_on: p.live_on ?? "", removed_on: p.removed_on ?? "", notes: p.notes ?? "",
              updated: p.updated_at ? `${p.updated_at.slice(0, 10)} · ${p.updated_by ?? "?"} (${p.updated_source})` : null,
            }}
            statuses={statuses.get(p.platform.slug) ?? []}
            editable={editable}
          />
        ))}
        {data.history.length > 0 && (
          <details className="pt-2 text-xs">
            <summary className="cursor-pointer text-muted hover:text-foreground">History ({data.history.length})</summary>
            <ul className="mt-2 space-y-0.5">
              {data.history.map((h, i) => (
                <li key={i} className="text-muted">
                  <span className="tabular-nums">{h.changed_at.slice(0, 16).replace("T", " ")}</span> · <span className="text-foreground">{h.platform}</span>:{" "}
                  {h.from ?? "not tracked"} → <span className="text-foreground">{h.to ?? "not tracked"}</span> · {h.changed_by ?? "?"} ({h.source})
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </PlatformsBox>
  );
}

// Frequency MRSS feed: where the title was sent, or a button to send it to its licensor's primary channel.
function FeedLine({ feed, titleId, editable }: { feed: Awaited<ReturnType<typeof getTitleFeed>>; titleId: string; editable: boolean }) {
  const ch = feed.channel;
  if (!ch) return null;
  const published = ch.published_at ? `Feed last published ${ch.published_at.slice(0, 16).replace("T", " ")} UTC.` : "The feed hasn't been published yet.";
  return (
    <div className="mb-3 rounded-md bg-background px-3 py-2 text-sm">
      {feed.sent ? (
        <p>
          In {ch.name}&apos;s MRSS feed since {feed.sent.at.slice(0, 10)}{feed.sent.by ? ` (sent by ${feed.sent.by})` : ""}.{" "}
          <span className="text-muted">{published}</span>
          {ch.error && <span className="block text-xs text-red-600">Last publish failed: {ch.error}</span>}
        </p>
      ) : ch.feed_enabled ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-muted">Not in {ch.name}&apos;s MRSS feed.</span>
          {editable && <SendToFrequency titleId={titleId} />}
        </div>
      ) : (
        <p className="text-muted">{ch.name} is this licensor&apos;s primary channel; its MRSS feed isn&apos;t run by Swerve Studio yet.</p>
      )}
    </div>
  );
}

// Frequency program: created (by the ingest) → validated (by an operator, with the button here).
function ProgramLine({ row, titleId, editable }: { row: TitlePlatform | undefined; titleId: string; editable: boolean }) {
  const code = row?.status?.code;
  if (code !== "program_created" && code !== "program_validated") return null;
  const when = row!.updated_at ? row!.updated_at.slice(0, 16).replace("T", " ") + " UTC" : "";
  const program = row!.platform_url ? (
    <> (<a href={row!.platform_url} target="_blank" rel="noreferrer" className="text-accent hover:underline">{row!.platform_ref ? `program ${row!.platform_ref}` : "open in Frequency"} ↗</a>)</>
  ) : row!.platform_ref ? ` (program ${row!.platform_ref})` : "";
  return (
    <div className="mb-3 rounded-md bg-background px-3 py-2 text-sm">
      {code === "program_created" ? (
        <div className="flex flex-wrap items-center gap-3">
          <span>Frequency program created{program}{when ? ` ${when}` : ""}. <span className="text-muted">Waiting for an operator to validate it.</span></span>
          {editable && <ValidateProgram titleId={titleId} />}
        </div>
      ) : (
        <p>Frequency program validated{program}{row!.updated_by ? ` by ${row!.updated_by}` : ""}{when ? ` on ${when}` : ""}.</p>
      )}
    </div>
  );
}

export function PlatformsBox({ children }: { children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-surface p-4 sm:p-5">
      <h2 className="mb-3 text-sm font-semibold">Platforms</h2>
      {children}
    </section>
  );
}
