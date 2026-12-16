"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const startsWith = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

// ── Top navbar ─────────────────────────────────────────────────────────────
export const TRACKER_TABS = [
  { href: "/titles-tracker/titles", label: "Titles" },
  { href: "/titles-tracker/series", label: "Series" },
  { href: "/titles-tracker/licensors", label: "Licensors" },
  { href: "/titles-tracker/platforms", label: "Platforms" },
  { href: "/titles-tracker/archived", label: "Archived" },
];

const NAV = [
  { href: "/titles-tracker/titles", label: "Titles Tracker", sections: ["/titles-tracker"] },
  { href: "/schedule", label: "Schedule", sections: ["/schedule"] },
  { href: "/vod", label: "VOD", sections: ["/vod"] },
  { href: "/ai-skills", label: "AI skills", sections: ["/ai-skills"] },
];

export function NavLinks() {
  const path = usePathname();
  return <Links active={(sections) => sections.some((s) => startsWith(path, s))} />;
}

// Rendered while the current path isn't known yet (prerendered shell).
export function NavLinksFallback() {
  return <Links active={() => false} />;
}

function Links({ active }: { active: (sections: string[]) => boolean }) {
  return (
    <nav className="flex gap-1 overflow-x-auto text-sm">
      {NAV.map((n) => (
        <Link
          key={n.href}
          href={n.href}
          className={`rounded-md px-3 py-1.5 whitespace-nowrap ${
            active(n.sections) ? "bg-subtle font-medium text-foreground" : "text-muted hover:text-foreground"
          }`}
        >
          {n.label}
        </Link>
      ))}
    </nav>
  );
}

// ── Titles Tracker tabs ────────────────────────────────────────────────────
export function TrackerTabs() {
  const path = usePathname();
  return <Tabs active={(href) => startsWith(path, href)} />;
}

export function TrackerTabsFallback() {
  return <Tabs active={() => false} />;
}

function Tabs({ active }: { active: (href: string) => boolean }) {
  return (
    <div role="tablist" aria-label="Titles Tracker" className="inline-flex max-w-full gap-1 overflow-x-auto rounded-lg border border-line bg-surface p-1">
      {TRACKER_TABS.map((t) => {
        const on = active(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            role="tab"
            aria-selected={on}
            className={`rounded-md px-3.5 py-1.5 text-sm whitespace-nowrap transition-colors ${
              on ? "bg-accent font-medium text-white shadow-sm" : "text-muted hover:bg-subtle hover:text-foreground"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}
