"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CHANNELS } from "@/lib/schedule-time";

const OPTIONS = Object.values(CHANNELS);
const selectCls = "min-w-56 rounded-md border border-line bg-surface px-3 py-1.5 text-sm font-medium";

// Channel switcher on the Schedule page, plus the channel's Programming Protocol button. Keeps the week (or the
// protocol page); the show filter is per channel, so it's dropped.
export function ScheduleTabs() {
  const router = useRouter();
  const [, , current = "", sub] = usePathname().split("/");
  const week = useSearchParams().get("week");
  const onProtocol = sub === "protocol";
  return (
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2 text-sm">
        <span className="text-muted">Channel</span>
        <select
          value={current}
          onChange={(e) => router.push(onProtocol ? `/schedule/${e.target.value}/protocol` : `/schedule/${e.target.value}${week ? `?week=${week}` : ""}`)}
          className={selectCls}
        >
          {OPTIONS.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
        </select>
      </label>
      {current && (
        <Link href={onProtocol ? `/schedule/${current}` : `/schedule/${current}/protocol`} className="rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:border-accent hover:text-accent">
          {onProtocol ? "← Back to schedule" : "Edit Programming Protocol"}
        </Link>
      )}
    </div>
  );
}

export function ScheduleTabsFallback() {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted">Channel</span>
      <select disabled className={selectCls}><option>Loading…</option></select>
    </label>
  );
}
