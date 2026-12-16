"use client";

import { useState } from "react";
import { createProtocolAction, saveSettingsAction } from "@/app/actions/protocols";
import { duration, weekSummary, type Protocol, type ProtocolChannel } from "@/lib/protocol-shared";
import { FixedBlocks } from "./FixedBlocks";
import { SeriesTargets } from "./SeriesTargets";
import { Label, Result, SectionHead, btnCls, ghostCls, inputCls, tdCls, thCls, useSave } from "./common";

const fmtTime = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" });

// Schedule → Edit Programming Protocol. Everything here is what Claude downloads before building the schedule.
export function ProtocolEditor({ slug, channel, protocol, canEdit, today }: {
  slug: string; channel: ProtocolChannel; protocol: Protocol | null; canEdit: boolean; today: string;
}) {
  const { pending, state, save } = useSave();
  if (!protocol)
    return (
      <div className="space-y-4">
        <h2 className="text-2xl font-semibold tracking-tight">{channel.name} Programming Protocol</h2>
        <div className="rounded-lg border border-line bg-surface px-4 py-8 text-center text-sm text-muted">
          <p>{channel.name} has no programming protocol yet.</p>
          {canEdit && (
            <button type="button" className={`${btnCls} mt-3`} disabled={pending} onClick={() => save(() => createProtocolAction(slug))}>
              {pending ? "Creating…" : "Create protocol"}
            </button>
          )}
          <div className="mt-2"><Result state={state} /></div>
        </div>
      </div>
    );

  return (
    <div className="space-y-10">
      <header className="grid gap-1.5 border-b-2 border-accent pb-4">
        <p className="font-mono text-[11px] tracking-wider text-muted uppercase">Frequency channel {channel.frequency_channel_id} · {channel.name} · all times ET</p>
        <h2 className="text-3xl font-bold tracking-tight">{channel.name} Programming Protocol</h2>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
          <span>Week <b className="text-foreground">Mon 00:00 → Sun 24:00 ET</b></span>
          <span className={protocol.active ? "text-green-700 dark:text-green-400" : "text-amber-700 dark:text-amber-400"}>{protocol.active ? "● Live" : "○ Off"}</span>
          {protocol.links.map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">{l.label} ↗</a>)}
        </div>
        <p className="text-xs text-muted">
          Last changed {fmtTime(protocol.updated_at)} ET{protocol.updated_by ? ` by ${protocol.updated_by}` : ""}.
          Claude downloads this protocol before each schedule run: <code className="font-mono">GET /api/schedule/protocols/{slug}</code>
          {" · "}<a href={`/api/schedule/protocols/${slug}`} target="_blank" rel="noreferrer" className="text-accent hover:underline">view JSON</a>
        </p>
      </header>

      <FixedBlocks slug={slug} protocol={protocol} canEdit={canEdit} today={today} />
      <SeriesTargets slug={slug} protocol={protocol} canEdit={canEdit} today={today} />
      <Placeholders protocol={protocol} today={today} />
      <Rules slug={slug} protocol={protocol} canEdit={canEdit} />
    </div>
  );
}

function Placeholders({ protocol, today }: { protocol: Protocol; today: string }) {
  const rows = protocol.series.filter((s) => s.placeholder_program_id || s.now_inside).sort((a, b) => a.position - b.position);
  if (!rows.length) return null;
  const fixed = new Map(weekSummary(protocol, today).series.map((r) => [r.series.id, r.fixed]));
  return (
    <section aria-labelledby="h-ph" className="space-y-3">
      <SectionHead id="h-ph" title="Premiere placeholders" hint="Claude updates “Now inside” each time it swaps a new episode in. Edit a series' placeholder in its Rules." />
      <div className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[800px] text-sm">
          <thead className="border-b border-line">
            <tr>
              <th className={thCls}>Show</th><th className={thCls}>Usually publishes</th><th className={`${thCls} text-right`}>Placeholder program</th>
              <th className={`${thCls} text-right`}>Length</th><th className={thCls}>Now inside</th><th className={`${thCls} text-right`}>Fixed / wk</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((s) => (
              <tr key={s.id}>
                <td className={`${tdCls} font-medium`}>{s.name}</td>
                <td className={`${tdCls} text-muted`}>{s.publishes ?? "—"}</td>
                <td className={`${tdCls} text-right font-mono text-xs`}>{s.placeholder_program_id ?? "none"}</td>
                <td className={`${tdCls} text-right tabular-nums`}>{s.placeholder_length_min ? duration(s.placeholder_length_min) : "—"}</td>
                <td className={tdCls}>
                  {s.now_inside ?? "—"}
                  {s.now_inside_updated_at && <div className="text-[11px] text-muted">swapped {fmtTime(s.now_inside_updated_at)} ET</div>}
                </td>
                <td className={`${tdCls} text-right tabular-nums`}>{fixed.get(s.id) ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}


function Rules({ slug, protocol, canEdit }: { slug: string; protocol: Protocol; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const list = (items: string[]) => items.length
    ? <ol className="grid max-w-4xl list-decimal gap-2 pl-5 text-sm">{items.map((t, i) => <li key={i}>{t}</li>)}</ol>
    : <p className="text-sm text-muted">None yet.</p>;
  return (
    <section aria-labelledby="h-rules" className="space-y-6">
      <SectionHead id="h-rules" title="Rules and settings"
        action={canEdit && !editing ? <button type="button" className={ghostCls} onClick={() => setEditing(true)}>Edit rules and settings</button> : undefined} />
      {editing ? <SettingsForm slug={slug} protocol={protocol} onDone={() => setEditing(false)} /> : (
        <>
          <div className="space-y-2">
            <h3 className="font-semibold">Hard rules</h3>
            {list(protocol.hard_rules)}
          </div>
          {protocol.upkeep_steps.length > 0 && (
            <div className="space-y-2">
              <h3 className="font-semibold">When a new episode arrives</h3>
              <p className="text-sm text-muted">The 30-minute check follows these steps after it ingests an episode and creates its program.</p>
              {list(protocol.upkeep_steps)}
            </div>
          )}
          <dl className="grid max-w-4xl gap-x-6 gap-y-2 rounded-lg border border-line bg-surface p-4 text-sm sm:grid-cols-[max-content_1fr]">
            <dt className="text-muted">Scheduled tasks use the targets</dt><dd>{protocol.active ? "Yes (live)" : "No (off)"}</dd>
            <dt className="text-muted">Fallback</dt><dd>{protocol.fallback || "—"}</dd>
            <dt className="text-muted">Spacing</dt><dd>{protocol.spacing || "—"}</dd>
            <dt className="text-muted">Channel operator</dt><dd>{protocol.operator_email || "—"} <span className="text-muted">(emailed when the schedule falls back to the library)</span></dd>
            <dt className="text-muted">Default shelf life</dt><dd>{protocol.default_shelf_days} days</dd>
            <dt className="text-muted">Default extended shelf life</dt><dd>{protocol.default_ext_shelf_days ? `${protocol.default_ext_shelf_days} days (used when content is thin)` : "none"}</dd>
            <dt className="text-muted">Default start tolerance</dt><dd>{protocol.default_tolerance_min ? `±${protocol.default_tolerance_min} min` : "exact"}</dd>
            <dt className="text-muted">Weekly target guardrail</dt><dd>{protocol.max_change_pct}% (bigger changes are flagged, not blocked)</dd>
            <dt className="text-muted">Recompute window</dt><dd>{protocol.recompute_hours} h</dd>
          </dl>
        </>
      )}
    </section>
  );
}

function SettingsForm({ slug, protocol, onDone }: { slug: string; protocol: Protocol; onDone: () => void }) {
  const [v, setV] = useState({
    active: protocol.active, fallback: protocol.fallback ?? "", spacing: protocol.spacing ?? "", operator_email: protocol.operator_email ?? "",
    default_shelf_days: String(protocol.default_shelf_days), default_ext_shelf_days: protocol.default_ext_shelf_days == null ? "" : String(protocol.default_ext_shelf_days),
    default_tolerance_min: String(protocol.default_tolerance_min), max_change_pct: String(protocol.max_change_pct), recompute_hours: String(protocol.recompute_hours),
    hard_rules: protocol.hard_rules.join("\n"), upkeep_steps: protocol.upkeep_steps.join("\n"), how_it_works: protocol.how_it_works.join("\n"),
    links: protocol.links.map((l) => `${l.label} | ${l.url}`).join("\n"),
  });
  const [linkError, setLinkError] = useState("");
  const { pending, state, save } = useSave();
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });

  function submit() {
    const links = v.links.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const [label, ...rest] = l.split("|"); return { label: label.trim(), url: rest.join("|").trim() }; });
    if (links.some((l) => !/^https?:\/\//.test(l.url))) return setLinkError("Each link line must be: Label | https://…");
    setLinkError("");
    save(() => saveSettingsAction(slug, { ...v, links }), onDone);
  }
  const area = `${inputCls} w-full font-[inherit]`;
  return (
    <div className="grid max-w-5xl gap-4 rounded-lg border border-line bg-surface p-4">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} />
        Live: the scheduled tasks fill flexible time from the series targets
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Label label="Fallback (when no series is owed airings)"><input value={v.fallback} onChange={set("fallback")} className={inputCls} /></Label>
        <Label label="Channel operator email (notified on library fallback)"><input type="email" value={v.operator_email} onChange={set("operator_email")} className={inputCls} /></Label>
        <Label label="Spacing rule" className="sm:col-span-2"><input value={v.spacing} onChange={set("spacing")} className={inputCls} /></Label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Label label="Default start tolerance (± min)"><input type="number" min={0} max={60} value={v.default_tolerance_min} onChange={set("default_tolerance_min")} className={`${inputCls} w-24`} /></Label>
        <Label label="Weekly target guardrail (%)"><input type="number" min={0} max={100} value={v.max_change_pct} onChange={set("max_change_pct")} className={`${inputCls} w-24`} /></Label>
        <Label label="Recompute window (hours)"><input type="number" min={1} max={336} value={v.recompute_hours} onChange={set("recompute_hours")} className={`${inputCls} w-24`} /></Label>
        <Label label="Default shelf life (days)"><input type="number" min={1} max={60} value={v.default_shelf_days} onChange={set("default_shelf_days")} className={`${inputCls} w-24`} /></Label>
        <Label label="Default extended shelf life (days)"><input type="number" min={1} max={60} value={v.default_ext_shelf_days} onChange={set("default_ext_shelf_days")} placeholder="none" className={`${inputCls} w-24`} /></Label>
      </div>
      <Label label="Hard rules (one per line)"><textarea rows={12} value={v.hard_rules} onChange={set("hard_rules")} className={area} /></Label>
      <Label label="When a new episode arrives (one step per line)"><textarea rows={6} value={v.upkeep_steps} onChange={set("upkeep_steps")} className={area} /></Label>
      <Label label="How the fill uses the rules (one per line)"><textarea rows={6} value={v.how_it_works} onChange={set("how_it_works")} className={area} /></Label>
      <Label label="Header links (one per line: Label | https://…)"><textarea rows={3} value={v.links} onChange={set("links")} className={`${area} font-mono text-xs`} /></Label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={btnCls} disabled={pending} onClick={submit}>{pending ? "Saving…" : "Save"}</button>
        <button type="button" className={ghostCls} onClick={onDone}>Cancel</button>
        {linkError && <span role="alert" className="text-xs text-red-600">{linkError}</span>}
        <Result state={state} />
      </div>
    </div>
  );
}
