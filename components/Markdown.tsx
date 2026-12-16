import type { ReactNode } from "react";

// A small Markdown renderer for the AI skills pages: headings, paragraphs, bullet and numbered lists (nested by
// indent), fenced code, inline `code`, **bold** and *italic*. Builds React elements (no HTML injection).

function inline(text: string, key = 0): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  let last = 0, m: RegExpExecArray | null, i = key;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("`")) out.push(<code key={i++} className="rounded bg-subtle px-1 py-0.5 font-mono text-[0.9em]">{t.slice(1, -1)}</code>);
    else if (t.startsWith("**")) out.push(<strong key={i++}>{t.slice(2, -2)}</strong>);
    else out.push(<em key={i++}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Item = { text: string; children: ListBlock[] };
type ListBlock = { kind: "ul" | "ol"; start: number; items: Item[]; indent: number };
type Block = { kind: "h"; level: number; text: string } | { kind: "p"; text: string } | { kind: "code"; text: string } | ListBlock;

const LIST = /^(\s*)([-*]|\d+[.)])\s+(.*)$/;

function parse(md: string): Block[] {
  const lines = md.replace(/\r/g, "").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) blocks.push({ kind: "p", text: para.join(" ") }); para = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line.trim())) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !/^```/.test(lines[i].trim())) code.push(lines[i]);
      blocks.push({ kind: "code", text: code.join("\n") });
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) { flush(); blocks.push({ kind: "h", level: h[1].length, text: h[2] }); continue; }
    const li = line.match(LIST);
    if (li) {
      flush();
      const indent = li[1].length, ordered = /\d/.test(li[2]);
      const item: Item = { text: li[3], children: [] };
      // Find the list this item belongs to: the last top-level list, or a nested list inside its last item.
      const top = blocks[blocks.length - 1];
      if (top && (top.kind === "ul" || top.kind === "ol")) {
        let list: ListBlock = top;
        while (indent > list.indent) {
          const parent = list.items[list.items.length - 1];
          const child = parent.children[parent.children.length - 1];
          if (child && indent >= child.indent) { list = child; continue; }
          const nl: ListBlock = { kind: ordered ? "ol" : "ul", start: ordered ? parseInt(li[2]) : 1, items: [], indent };
          parent.children.push(nl);
          list = nl;
          break;
        }
        list.items.push(item);
      } else blocks.push({ kind: ordered ? "ol" : "ul", start: ordered ? parseInt(li[2]) : 1, items: [item], indent });
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    // A continuation line of a list item (indented, no marker).
    const top = blocks[blocks.length - 1];
    if (!para.length && /^\s{2,}\S/.test(line) && top && (top.kind === "ul" || top.kind === "ol")) {
      let list: ListBlock = top;
      for (;;) {
        const last = list.items[list.items.length - 1];
        const child = last.children[last.children.length - 1];
        if (child) { list = child; continue; }
        last.text += ` ${line.trim()}`;
        break;
      }
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}

function List({ b }: { b: ListBlock }) {
  const items = b.items.map((it, i) => (
    <li key={i}>
      {inline(it.text)}
      {it.children.map((c, j) => <List key={j} b={c} />)}
    </li>
  ));
  return b.kind === "ol"
    ? <ol start={b.start} className="my-2 list-decimal space-y-1.5 pl-6">{items}</ol>
    : <ul className="my-2 list-disc space-y-1.5 pl-6">{items}</ul>;
}

export function Markdown({ source }: { source: string }) {
  return (
    <div className="max-w-3xl text-sm leading-relaxed">
      {parse(source).map((b, i) => {
        if (b.kind === "h") {
          const cls = ["", "mt-2 text-2xl font-bold tracking-tight", "mt-8 border-b border-line pb-1 text-lg font-semibold", "mt-6 font-semibold", "mt-4 font-medium"][b.level];
          const Tag = (["h1", "h1", "h2", "h3", "h4"] as const)[b.level];
          return <Tag key={i} className={cls}>{inline(b.text)}</Tag>;
        }
        if (b.kind === "p") return <p key={i} className="my-3">{inline(b.text)}</p>;
        if (b.kind === "code") return <pre key={i} className="my-3 overflow-x-auto rounded-md border border-line bg-subtle p-3 font-mono text-xs">{b.text}</pre>;
        return <List key={i} b={b} />;
      })}
    </div>
  );
}
