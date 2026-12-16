"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import type { ProtocolState } from "@/app/actions/protocols";

// Shared bits of the Programming Protocol editor.

export const inputCls = "rounded-md border border-line bg-background px-2 py-1 text-sm disabled:opacity-60";
export const btnCls = "rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-60";
export const ghostCls = "rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-60";
export const linkCls = "text-xs text-accent underline-offset-2 hover:underline disabled:text-muted disabled:no-underline";
export const thCls = "px-2 py-2 text-left text-[11px] font-medium tracking-wide text-muted uppercase";
export const tdCls = "px-2 py-2 align-top";

// Runs a server action in a transition and keeps its last result.
export function useSave() {
  const [pending, start] = useTransition();
  const [state, setState] = useState<ProtocolState>({});
  function save(fn: () => Promise<ProtocolState>, onOk?: () => void) {
    start(async () => {
      const r = await fn();
      setState(r);
      if (r.ok) onOk?.();
    });
  }
  return { pending, state, save, clear: () => setState({}) };
}

export function Result({ state }: { state: ProtocolState }) {
  if (state.error)
    return (
      <div role="alert" className="text-xs text-red-600 dark:text-red-400">
        {state.error}
        {state.fieldErrors && (
          <ul className="mt-1 list-disc pl-4">
            {Object.entries(state.fieldErrors).map(([k, v]) => <li key={k}><span className="font-mono">{k}</span>: {v}</li>)}
          </ul>
        )}
      </div>
    );
  if (state.ok) return <p role="status" className="text-xs text-muted">{state.ok}</p>;
  return null;
}

export function SectionHead({ id, title, hint, action }: { id: string; title: string; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <div className="max-w-3xl">
        <h2 id={id} className="text-lg font-semibold tracking-tight">{title}</h2>
        {hint && <p className="text-sm text-muted">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

export function Label({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`grid gap-1 text-xs text-muted ${className ?? ""}`}>
      {label}
      {children}
    </label>
  );
}

// Number input that saves when it loses focus or Enter is pressed, and only when the value changed.
export function NumberCell({ value, onCommit, disabled, min, max, placeholder, label }: {
  value: number | null; onCommit: (v: number | null) => void; disabled?: boolean; min?: number; max?: number; placeholder?: string; label: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value == null ? "" : String(value));
  function commit() {
    if (draft === null) return;
    const v = draft.trim() === "" ? null : Math.round(Number(draft));
    setDraft(null);
    if (v !== value && (v === null || Number.isFinite(v))) onCommit(v);
  }
  return (
    <input
      type="number" inputMode="numeric" aria-label={label} value={shown} min={min} max={max} placeholder={placeholder} disabled={disabled}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setDraft(null); }}
      className={`${inputCls} w-16 text-right tabular-nums`}
    />
  );
}

export const TYPE_COLORS = {
  live: "bg-orange-600 dark:bg-orange-500",
  placeholder: "bg-amber-500 dark:bg-amber-600",
  episode: "bg-blue-600 dark:bg-blue-500",
} as const;
export const FLEX_STYLE = { backgroundImage: "repeating-linear-gradient(135deg, var(--line) 0 6px, transparent 6px 10px)" };

// Drag-and-drop reordering for a list or table rows. Rows only become draggable while their grip is held, so text and
// inputs in the row keep working. The grip also takes ↑ / ↓ keys, for keyboards.
//   const dnd = useDragReorder((from, to) => ...);  <tr {...dnd.row(i)}> ... <span {...dnd.grip(i, count, "Move X")}>⋮⋮</span>
export function useDragReorder(onMove: (from: number, to: number) => void) {
  const [armed, setArmed] = useState<number | null>(null);
  const [drag, setDrag] = useState<number | null>(null); // for styling
  const [over, setOver] = useState<{ i: number; after: boolean } | null>(null);
  // Refs, not state: drag events arrive before React re-renders, and they must see the current drag at once.
  const dragRef = useRef<number | null>(null);
  const overRef = useRef<{ i: number; after: boolean } | null>(null);
  const end = () => { setArmed(null); setDrag(null); setOver(null); dragRef.current = null; overRef.current = null; };
  const line = (after: boolean) => after
    ? "shadow-[inset_0_-2px_0_var(--accent)] [&>td]:shadow-[inset_0_-2px_0_var(--accent)]"
    : "shadow-[inset_0_2px_0_var(--accent)] [&>td]:shadow-[inset_0_2px_0_var(--accent)]";
  return {
    row: (i: number) => ({
      draggable: armed === i,
      onDragStart: (e: React.DragEvent) => { dragRef.current = i; setDrag(i); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", String(i)); } catch {} },
      // Both enter and over must accept the drag, or the browser drops nowhere.
      onDragEnter: (e: React.DragEvent) => { if (dragRef.current !== null) e.preventDefault(); },
      onDragOver: (e: React.DragEvent) => {
        if (dragRef.current === null) return;
        e.preventDefault();
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const after = e.clientY > r.top + r.height / 2;
        if (overRef.current?.i !== i || overRef.current.after !== after) { overRef.current = { i, after }; setOver({ i, after }); }
      },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        const from = dragRef.current;
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const target = { i, after: e.clientY > r.top + r.height / 2 }; // where it was dropped, even with no dragover before
        if (from !== null) {
          let to = target.i + (target.after ? 1 : 0);
          if (from < to) to--;
          if (to !== from) onMove(from, to);
        }
        end();
      },
      onDragEnd: end,
      className: drag === i ? "opacity-40" : over?.i === i && drag !== null ? line(over.after) : "",
    }),
    grip: (i: number, count: number, label: string) => ({
      role: "button", tabIndex: 0, "aria-label": `${label} (drag, or press the up and down arrow keys)`, title: "Drag to reorder",
      onMouseDown: () => setArmed(i), onMouseUp: () => setArmed(null), onTouchStart: () => setArmed(i),
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === "ArrowUp" && i > 0) { e.preventDefault(); onMove(i, i - 1); }
        if (e.key === "ArrowDown" && i < count - 1) { e.preventDefault(); onMove(i, i + 1); }
      },
      className: "cursor-grab select-none px-1 font-bold tracking-[-2px] text-muted hover:text-accent active:cursor-grabbing",
    }),
  };
}

// Moves one item of a list to another position.
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}
