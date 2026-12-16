"use client";

import { Fragment, useState, useTransition } from "react";
import { addSeriesAction, deleteSeriesAction, reorderSeriesAction, saveSeriesAction } from "@/app/actions/protocols";
import {
  DAYPART_NAMES, DAYPARTS, extShelf, perEpisode, weekSummary, type Daypart, type Protocol, type ProtocolSeries, type SeriesStats,
} from "@/lib/protocol-shared";
import { Label, NumberCell, Result, SectionHead, btnCls, ghostCls, inputCls, linkCls, moveItem, tdCls, thCls, useDragReorder, useSave } from "./common";

export function SeriesTargets({ slug, protocol, canEdit, today }: { slug: string; protocol: Protocol; canEdit: boolean; today: string }) {
  const [open, setOpen] = useState<{ id: string; panel: "rules" | "boost" } | null>(null);
  const [adding, setAdding] = useState(false);
  const { pending, state, save } = useSave();
  const sum = weekSummary(protocol, today);
  const defExt = protocol.default_ext_shelf_days;
  const fmt1 = (n: number) => (Math.round(n * 10) / 10).toString();

  const commit = (s: ProtocolSeries, values: Record<string, unknown>) => save(() => saveSeriesAction(slug, s.id, values));

  // Drag and drop: the new order shows at once and is saved; the page's data replaces it when the save is done.
  const [order, setOrder] = useState<string[] | null>(null);
  const [, startReorder] = useTransition();
  const rows = order ? order.map((id) => sum.series.find((r) => r.series.id === id)!).filter(Boolean) : sum.series;
  const dnd = useDragReorder((from, to) => {
    const ids = moveItem(rows.map((r) => r.series.id), from, to);
    setOrder(ids);
    startReorder(async () => {
      await new Promise<void>((done) => save(async () => { const r = await reorderSeriesAction(slug, ids); done(); return r; }));
      setOrder(null);
    });
  });

  return (
    <section aria-labelledby="h-series" className="space-y-3">
      <SectionHead
        id="h-series" title="Series targets for flexible time"
        hint="Change a weekly target, add a temporary boost, or edit how long new episodes keep airing. The weekly review fills in last week's actuals and a suggested target."
      />
      <div className={`rounded-md border border-line border-l-4 bg-surface px-3 py-2 text-sm ${protocol.active ? "border-l-green-600" : "border-l-amber-500"}`}>
        {protocol.active
          ? "Live: the scheduled tasks fill all flexible time from these targets and curves, newest episodes first."
          : "Off: the scheduled tasks are not using these targets yet. Turn it on in Settings below."}
      </div>
      {protocol.how_it_works.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">How the fill uses these rules</summary>
          <ol className="mt-2 grid max-w-4xl list-decimal gap-1 pl-5 text-muted">
            {protocol.how_it_works.map((t, i) => <li key={i}>{t}</li>)}
            {protocol.spacing && <li>Spacing on this channel: {protocol.spacing}</li>}
          </ol>
        </details>
      )}
      <div className="grid gap-1.5 rounded-lg border border-line bg-surface p-3 text-sm">
        <div className="flex flex-wrap justify-between gap-3">
          <span>Flexible capacity <b className="tabular-nums">{fmt1(sum.flexibleHours)} h</b> · targets use <b className="tabular-nums">{fmt1(sum.usedHours)} h</b></span>
          <span className={sum.spareHours >= 0 ? "text-muted" : "font-semibold text-red-600"}>
            {sum.spareHours >= 0 ? `${fmt1(sum.spareHours)} h left for ${protocol.fallback || "the fallback"}` : `${fmt1(-sum.spareHours)} h over capacity`}
          </span>
        </div>
        <div role="img" aria-label={`Targets use ${fmt1(sum.usedHours)} of ${fmt1(sum.flexibleHours)} flexible hours`} className="relative h-3.5 overflow-hidden rounded border border-line bg-background">
          <i className={`absolute inset-y-0 left-0 ${sum.usedHours > sum.flexibleHours ? "bg-red-600" : "bg-green-600"}`} style={{ width: `${Math.min(100, sum.flexibleHours ? (sum.usedHours / sum.flexibleHours) * 100 : 0)}%` }} />
        </div>
        {sum.spareHours < 0 && <p className="text-xs text-amber-700 dark:text-amber-400">Targets do not fit. Lower a target, or the fill shrinks every series in proportion. Fixed blocks are not affected.</p>}
      </div>

      <div className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="border-b border-line">
            <tr>
              <th className={thCls}>Series</th>
              <th className={`${thCls} text-right`} title="Airings in the fixed blocks above">Fixed</th>
              <th className={`${thCls} text-right`} title="Airings per Mon–Sun week, fixed blocks included">Target</th>
              <th className={`${thCls} text-right`} title="Days an episode may air, release day included. Blank = no limit (library).">Shelf life</th>
              <th className={`${thCls} text-right`} title={`How old a title may be when content is thin (usually weekends and Mondays), before the fallback. Blank = default${defExt ? ` (${defExt} days)` : " (none)"}.`}>Ext. shelf</th>
              <th className={`${thCls} text-right`} title="Airings placed in flexible time: target minus fixed">Flexible</th>
              <th className={`${thCls} text-right`}>Hours</th>
              <th className={thCls}>Each new episode</th>
              <th className={`${thCls} text-right`}>Last week</th>
              <th className={`${thCls} text-right`}>Rel. perf.</th>
              <th className={`${thCls} text-right`}>Suggested</th>
              <th className={thCls} />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {!rows.length && <tr><td colSpan={12} className={`${tdCls} text-muted`}>No series yet.</td></tr>}
            {rows.map((r, i) => {
              const s = r.series;
              const per = perEpisode(r, defExt);
              return (
                <Fragment key={s.id}>
                  <tr {...(canEdit ? dnd.row(i) : {})}>
                    <td className={`${tdCls} min-w-44`}>
                      <div className="flex items-start gap-1.5">
                        {canEdit && <span {...dnd.grip(i, rows.length, `Move ${s.name}`)}>⋮⋮</span>}
                        <div>
                          <div className="font-medium">{s.name}</div>
                          <div className="font-mono text-[11px] text-muted">{s.key}</div>
                          {s.note && <div className="text-xs text-muted">{s.note}</div>}
                          {r.boost !== 0 && (
                            <span title={s.boost_note ?? ""} className="mt-0.5 inline-block rounded-full border border-accent px-1.5 font-mono text-[10.5px] text-accent">
                              {r.boost > 0 ? "+" : ""}{r.boost} until {s.boost_until?.slice(5)}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>{r.fixed || "—"}</td>
                    <td className={`${tdCls} text-right`}>
                      {canEdit ? <NumberCell label={`Weekly target for ${s.name}`} value={s.target} min={0} onCommit={(v) => commit(s, { target: v ?? 0 })} /> : s.target}
                      {r.belowFixed && <div className="text-[11px] text-amber-700 dark:text-amber-400" title="Fixed blocks stay; remove them above to cut further.">below fixed</div>}
                    </td>
                    <td className={`${tdCls} text-right`}>
                      {canEdit ? <NumberCell label={`Shelf life in days for ${s.name}`} value={s.shelf_days} min={1} max={60} placeholder="none" onCommit={(v) => commit(s, { shelf_days: v })} /> : s.shelf_days ?? "No limit"}
                      <div className="text-[11px] text-muted">{s.shelf_days == null ? "no limit" : "days"}</div>
                    </td>
                    <td className={`${tdCls} text-right`}>
                      {s.shelf_days == null ? "—" : canEdit
                        ? <NumberCell label={`Extended shelf life in days for ${s.name}`} value={s.ext_shelf_days} min={s.shelf_days + 1} max={60} placeholder={defExt && defExt > s.shelf_days ? String(defExt) : "none"} onCommit={(v) => commit(s, { ext_shelf_days: v })} />
                        : extShelf(s, defExt) ?? "—"}
                      {s.shelf_days != null && <div className="text-[11px] text-muted">{s.ext_shelf_days ? "days" : extShelf(s, defExt) ? "default" : "none"}</div>}
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>{r.flexible}</td>
                    <td className={`${tdCls} text-right tabular-nums`}>{fmt1(r.flexibleHours)}</td>
                    <td className={`${tdCls} min-w-48 text-xs`}>
                      <div>{per.text}</div>
                      {per.sub.map((t, j) => <div key={j} className="font-mono text-[11px] text-muted">{t}</div>)}
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>
                      {s.last_week_actual ?? "—"}
                      {s.last_week_actual != null && s.last_week_target != null && (
                        <div className={`text-[11px] ${s.last_week_actual > s.last_week_target ? "text-green-700" : s.last_week_actual < s.last_week_target ? "text-red-600" : "text-muted"}`}>
                          {s.last_week_actual - s.last_week_target > 0 ? "+" : ""}{s.last_week_actual - s.last_week_target} vs {s.last_week_target}
                        </div>
                      )}
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>{s.rel_perf != null ? `${s.rel_perf > 0 ? "+" : ""}${Math.round(s.rel_perf * 100)}%` : "—"}</td>
                    <td className={`${tdCls} text-right`}>
                      {s.suggested_target != null && s.suggested_target !== s.target && canEdit
                        ? <button type="button" className={ghostCls} title={s.suggestion_why ?? ""} disabled={pending} onClick={() => commit(s, { target: s.suggested_target })}>Use {s.suggested_target}</button>
                        : s.suggested_target ?? "—"}
                    </td>
                    <td className={`${tdCls} text-right whitespace-nowrap`}>
                      {canEdit && <><button type="button" className={linkCls} onClick={() => setOpen(open?.id === s.id && open.panel === "boost" ? null : { id: s.id, panel: "boost" })}>Boost</button><span className="text-muted"> · </span></>}
                      <button type="button" className={linkCls} aria-expanded={open?.id === s.id && open.panel === "rules"} onClick={() => setOpen(open?.id === s.id && open.panel === "rules" ? null : { id: s.id, panel: "rules" })}>
                        {open?.id === s.id && open.panel === "rules" ? "Close" : "Rules"}
                      </button>
                    </td>
                  </tr>
                  {open?.id === s.id && (
                    <tr className="bg-background">
                      <td colSpan={12} className="p-3">
                        {open.panel === "boost"
                          ? <BoostForm slug={slug} s={s} today={today} onDone={() => setOpen(null)} />
                          : <RulesForm slug={slug} protocol={protocol} r={r} canEdit={canEdit} onDone={() => setOpen(null)} />}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <Result state={state} />
      {canEdit && (adding ? <AddSeries slug={slug} onDone={() => setAdding(false)} /> : <button type="button" className={ghostCls} onClick={() => setAdding(true)}>Add series</button>)}
    </section>
  );
}

function BoostForm({ slug, s, today, onDone }: { slug: string; s: ProtocolSeries; today: string; onDone: () => void }) {
  const [amount, setAmount] = useState(s.boost_amount?.toString() ?? "");
  const [until, setUntil] = useState(s.boost_until ?? "");
  const [note, setNote] = useState(s.boost_note ?? "");
  const [msg, setMsg] = useState("");
  const { pending, state, save } = useSave();
  function submit() {
    const a = Math.round(Number(amount));
    if (!a || !until) return setMsg("Enter a number of airings and an end date.");
    if (until < today) return setMsg("The end date has passed. Pick today or later.");
    setMsg("");
    save(() => saveSeriesAction(slug, s.id, { boost_amount: a, boost_until: until, boost_note: note }), onDone);
  }
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Label label="Extra airings (negative to cut)"><input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${inputCls} w-24`} /></Label>
      <Label label="Until (ET date, inclusive)"><input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={inputCls} /></Label>
      <Label label="Why"><input value={note} onChange={(e) => setNote(e.target.value)} className={`${inputCls} w-64`} /></Label>
      <button type="button" className={btnCls} disabled={pending} onClick={submit}>Save boost</button>
      <button type="button" className={ghostCls} disabled={pending || s.boost_amount == null}
        onClick={() => save(() => saveSeriesAction(slug, s.id, { boost_amount: null, boost_until: null, boost_note: null }), onDone)}>Remove boost</button>
      <button type="button" className={ghostCls} onClick={onDone}>Close</button>
      {msg && <span className="text-xs text-amber-700 dark:text-amber-400">{msg}</span>}
      <Result state={state} />
    </div>
  );
}

type Draft = Record<string, string>;
const TEXT_FIELDS: [keyof ProtocolSeries, string, string][] = [
  ["name", "Name", "w-64"], ["key", "Key (for the API)", "w-40"],
  ["episodes_per_week", "New episodes / week", "w-24"], ["avg_length_min", "Avg length (min)", "w-24"],
  ["shelf_days", "Shelf life (days, blank = library)", "w-24"], ["ext_shelf_days", "Extended shelf life (days)", "w-24"],
  ["curve", "Curve by day of age (%)", "w-40"],
  ["live_program_id", "Live program id", "w-32"], ["live_length_min", "Live program length (min)", "w-24"],
  ["placeholder_program_id", "Placeholder program id", "w-32"], ["placeholder_length_min", "Placeholder length (min)", "w-24"],
  ["placeholder_video_id", "Placeholder video id", "w-48"],
  ["publishes", "Usually publishes", "w-72"], ["now_inside", "Now inside the placeholder", "w-96"], ["note", "Note", "w-96"],
];

function RulesForm({ slug, protocol, r, canEdit, onDone }: { slug: string; protocol: Protocol; r: SeriesStats; canEdit: boolean; onDone: () => void }) {
  const s = r.series;
  const init: Draft = Object.fromEntries(TEXT_FIELDS.map(([k]) => [k, k === "curve" ? s.curve.join(", ") : s[k] == null ? "" : String(s[k])]));
  const [d, setD] = useState<Draft>(init);
  const [dayparts, setDayparts] = useState<Daypart[]>(s.dayparts);
  const [confirm, setConfirm] = useState(false);
  const { pending, state, save } = useSave();
  const used = protocol.blocks.filter((b) => b.programs.some((p) => p.series_id === s.id));

  function submit() {
    const values: Record<string, unknown> = {};
    for (const [k] of TEXT_FIELDS) if (d[k] !== init[k]) values[k] = d[k];
    if (dayparts.join() !== s.dayparts.join()) values.dayparts = dayparts.length ? dayparts : null;
    if (!Object.keys(values).length) return onDone();
    save(() => saveSeriesAction(slug, s.id, values), onDone);
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-3">
        {TEXT_FIELDS.map(([k, label, w]) => (
          <Label key={k} label={label}>
            <input value={d[k]} disabled={!canEdit} onChange={(e) => setD({ ...d, [k]: e.target.value })} className={`${inputCls} ${w}`}
              placeholder={k === "curve" ? "e.g. 0, 60, 40" : k === "shelf_days" ? "library" : undefined} />
          </Label>
        ))}
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line px-2 py-1 text-xs text-muted">
          <legend className="px-1">Dayparts it may fill</legend>
          {DAYPARTS.map((k) => (
            <label key={k} className="flex items-center gap-1 text-sm text-foreground">
              <input type="checkbox" disabled={!canEdit} checked={dayparts.includes(k)} onChange={(e) => setDayparts(e.target.checked ? DAYPARTS.filter((x) => x === k || dayparts.includes(x)) : dayparts.filter((x) => x !== k))} />
              {DAYPART_NAMES[k]}
            </label>
          ))}
        </fieldset>
      </div>
      <p className="max-w-4xl text-xs text-muted">
        Day 1 is the release day. The curve splits each episode&apos;s flexible airings across its shelf life (one value per day, up to the extended shelf life);
        fixed blocks are on top of it. Extended shelf life: when there isn&apos;t enough content within the shelf life (usually weekends and Mondays), titles may be scheduled up to that many days old, before the fallback. Blank = the protocol default ({protocol.default_shelf_days} days shelf life, {protocol.default_ext_shelf_days ?? "no"} days extended).
        Changing the shelf life in the table resizes the curve for you. The live and placeholder program ids and lengths are what the fixed blocks air.
      </p>
      {s.review_week && <p className="text-xs text-muted">Weekly review {s.review_week}{s.suggestion_why ? `: ${s.suggestion_why}` : ""}</p>}
      {s.now_inside_updated_at && <p className="text-xs text-muted">Placeholder last swapped {new Date(s.now_inside_updated_at).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" })} ET</p>}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={btnCls} disabled={pending} onClick={submit}>{pending ? "Saving…" : "Save rules"}</button>
          <button type="button" className={ghostCls} onClick={onDone}>Cancel</button>
          <button type="button" className={`${linkCls} ${confirm ? "text-red-600" : ""}`} disabled={pending || used.length > 0}
            title={used.length ? `In ${used.map((b) => b.name).join(", ")}. Remove it from those blocks first.` : ""}
            onClick={() => { if (!confirm) { setConfirm(true); return; } save(() => deleteSeriesAction(slug, s.id), onDone); }}>
            {confirm ? "Confirm remove series" : "Remove series"}
          </button>
          {used.length > 0 && <span className="text-xs text-muted">In {used.length} fixed block{used.length === 1 ? "" : "s"}, so it can&apos;t be removed.</span>}
          <Result state={state} />
        </div>
      )}
    </div>
  );
}

function AddSeries({ slug, onDone }: { slug: string; onDone: () => void }) {
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [target, setTarget] = useState("0");
  const [shelf, setShelf] = useState("3");
  const [len, setLen] = useState("60");
  const { pending, state, save } = useSave();
  const autoKey = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return (
    <div className="grid gap-2 rounded-lg border border-line bg-surface p-3">
      <div className="flex flex-wrap items-end gap-3">
        <Label label="Name"><input value={name} onChange={(e) => setName(e.target.value)} className={`${inputCls} w-64`} placeholder="e.g. Hot Topics with Don Lemon" /></Label>
        <Label label="Key (for the API)"><input value={key} onChange={(e) => setKey(e.target.value)} placeholder={autoKey || "hot-topics"} className={`${inputCls} w-40`} /></Label>
        <Label label="Weekly target"><input type="number" min={0} value={target} onChange={(e) => setTarget(e.target.value)} className={`${inputCls} w-20`} /></Label>
        <Label label="Shelf life (days, blank = library)"><input type="number" min={1} max={60} value={shelf} onChange={(e) => setShelf(e.target.value)} className={`${inputCls} w-20`} /></Label>
        <Label label="Avg length (min)"><input type="number" min={1} value={len} onChange={(e) => setLen(e.target.value)} className={`${inputCls} w-20`} /></Label>
        <button type="button" className={btnCls} disabled={pending || !name.trim()}
          onClick={() => save(() => addSeriesAction(slug, { name, key: key || autoKey, target, shelf_days: shelf, avg_length_min: len }), onDone)}>
          {pending ? "Adding…" : "Add series"}
        </button>
        <button type="button" className={ghostCls} onClick={onDone}>Cancel</button>
      </div>
      <p className="text-xs text-muted">Set the curve, dayparts and program ids in the series&apos; Rules after adding it.</p>
      <Result state={state} />
    </div>
  );
}
