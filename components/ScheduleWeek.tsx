"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState, type ComponentProps } from "react";
import { programKey, ScheduleCalendar, ScheduleLegend } from "@/components/ScheduleCalendar";
import type { AgeClass, Airing } from "@/lib/schedule-time";

// The newest titles of the series in the channel's programming protocol (lib/schedule.ts recentChannelTitles).
export type RecentTitle = {
  id: string; title: string; series: string | null; season: number | null; episode: number | null;
  releaseDate: string | null; licensor: string | null;
  frequencyUrl: string | null;
};

// The show filter lives in the URL (?show=...) so it survives week changes and reloads. It's applied here in the
// browser, so picking a show doesn't fetch the week from Frequency again.

const showOf = (a: Airing) => a.series || a.title;

function useShow() {
  return useSearchParams().get("show") ?? "";
}

export function ShowFilter({ airings }: { airings: Airing[] }) {
  const params = useSearchParams();
  const show = params.get("show") ?? "";
  const counts = new Map<string, number>();
  for (const a of airings) counts.set(showOf(a), (counts.get(showOf(a)) ?? 0) + 1);
  const shows = [...counts.keys()].sort((x, y) => x.localeCompare(y));

  function pick(value: string) {
    const next = new URLSearchParams(params.toString());
    if (value) next.set("show", value);
    else next.delete("show");
    const qs = next.toString();
    window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
  }

  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted">Show</span>
      <select
        value={show}
        onChange={(e) => pick(e.target.value)}
        className="max-w-64 rounded-md border border-line bg-surface px-2 py-1 text-sm"
      >
        <option value="">All shows ({airings.length})</option>
        {show && !counts.has(show) && <option value={show}>{show} (0)</option>}
        {shows.map((s) => (
          <option key={s} value={s}>{s} ({counts.get(s)})</option>
        ))}
      </select>
    </label>
  );
}

export function FilteredSchedule({ airings, recent, ...calendar }: Omit<ComponentProps<typeof ScheduleCalendar>, "airings" | "highlight"> & {
  airings: Airing[]; recent: RecentTitle[];
}) {
  const show = useShow();
  const [hovered, setHovered] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const shown = show ? airings.filter((a) => showOf(a) === show) : airings;
  const counts: Partial<Record<AgeClass, number>> = {};
  for (const a of shown) counts[a.ageClass] = (counts[a.ageClass] ?? 0) + 1;

  // Search by episode or series title: its airings are highlighted in the calendar, and Recent episodes narrows to it.
  const q = query.trim().toLowerCase();
  const has = (...texts: (string | null | undefined)[]) => texts.some((t) => t?.toLowerCase().includes(q));
  const found = useMemo(() => {
    if (!q) return null;
    const keys = new Set<string>();
    let n = 0;
    for (const a of shown) if (has(a.title, a.series)) { keys.add(programKey(a)); n++; }
    return { keys, airings: n };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, shown]);
  const recentShown = q ? recent.filter((t) => has(t.title, t.series)) : recent;
  const highlight = hovered ? new Set([hovered]) : found?.keys ?? null;

  return (
    <>
      <ScheduleLegend counts={counts} />
      {show && shown.length === 0 && (
        <p className="rounded-md bg-subtle px-3 py-2 text-sm text-muted">&ldquo;{show}&rdquo; doesn&apos;t air this week.</p>
      )}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_17rem]">
        <ScheduleCalendar airings={shown} highlight={highlight} {...calendar} />
        <div className="space-y-3 xl:sticky xl:top-20">
          <ScheduleSearch query={query} onChange={setQuery} airings={found?.airings ?? null} />
          <RecentEpisodes recent={recentShown} airings={shown} onHover={setHovered} filtered={!!q} />
        </div>
      </div>
    </>
  );
}

function ScheduleSearch({ query, onChange, airings }: { query: string; onChange: (q: string) => void; airings: number | null }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-3">
      <label htmlFor="schedule-search" className="text-sm font-semibold">Search</label>
      <div className="relative mt-1.5">
        <input
          id="schedule-search" type="search" value={query} placeholder="Episode or series title"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") onChange(""); }}
          className="w-full rounded-md border border-line bg-surface px-2 py-1 text-sm focus:border-accent focus:outline-none"
        />
      </div>
      {airings !== null && (
        <p className="mt-1.5 text-[11px] text-muted" aria-live="polite">
          {airings ? `${airings} airing${airings === 1 ? "" : "s"} highlighted this week` : "Nothing matching airs this week"}
        </p>
      )}
    </div>
  );
}

// Newest titles for the channel. Hovering one highlights its airings in the calendar.
function RecentEpisodes({ recent, airings, onHover, filtered }: {
  recent: RecentTitle[]; airings: Airing[]; onHover: (id: string | null) => void; filtered?: boolean;
}) {
  const aired = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of airings) if (a.titleId) m.set(a.titleId, (m.get(a.titleId) ?? 0) + 1);
    return m;
  }, [airings]);
  return (
    <aside className="rounded-lg border border-line bg-surface" onMouseLeave={() => onHover(null)}>
      <h3 className="border-b border-line px-3 py-2 text-sm font-semibold">Recent episodes</h3>
      {recent.length === 0 ? (
        <p className="px-3 py-4 text-xs text-muted">{filtered ? "No recent episodes match." : "No titles in the tracker for this channel yet."}</p>
      ) : (
        <ol className="max-h-[60vh] divide-y divide-line overflow-y-auto">
          {recent.map((t) => {
            const n = aired.get(t.id) ?? 0;
            const se = t.season != null && t.episode != null ? `S${t.season}E${t.episode}` : null;
            return (
              <li key={t.id}>
                <Link
                  // The video in Frequency Studio when its program exists (as on QC programs), else the tracker title.
                  href={t.frequencyUrl ?? `/titles-tracker/titles/${t.id}`}
                  {...(t.frequencyUrl ? { target: "_blank", rel: "noreferrer", title: "Open in Frequency Studio" } : {})}
                  onMouseEnter={() => onHover(t.id)}
                  onFocus={() => onHover(t.id)}
                  onBlur={() => onHover(null)}
                  className="block px-3 py-2 hover:bg-subtle/60 focus:bg-subtle/60 focus:outline-none"
                >
                  <span className="line-clamp-2 text-xs font-medium">{t.title}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                    <span className="truncate">{[t.series ?? t.licensor, se].filter(Boolean).join(" · ")}</span>
                    <span className="ml-auto shrink-0 tabular-nums">{t.releaseDate?.slice(5).replace("-", "/")}</span>
                  </span>
                  <span className={`mt-1 inline-block rounded px-1.5 py-px text-[10px] ${n ? "bg-accent/10 text-accent" : "bg-subtle text-muted"}`}>
                    {n ? `${n}× this week` : "Not scheduled this week"}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}

// A week link that keeps the chosen show.
export function WeekLink({ href, ...rest }: ComponentProps<typeof Link> & { href: string }) {
  const show = useShow();
  const sep = href.includes("?") ? "&" : "?";
  return <Link href={show ? `${href}${sep}show=${encodeURIComponent(show)}` : href} {...rest} />;
}
