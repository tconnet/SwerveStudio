import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { TableSkeleton } from "@/components/ui";
import { listSkills } from "@/lib/ai-skills";
import { requireUser } from "@/lib/auth";

export const metadata: Metadata = { title: "AI skills" };

// AI skills: instructions (SKILL.md files) that teach an AI how to do Swerve work, e.g. scheduling a channel.
export default function AiSkillsPage() {
  return (
    <>
      <div className="mb-6 space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">AI skills</h1>
        <p className="max-w-3xl text-sm text-muted">
          Instructions that teach an AI how to do Swerve work. Open one to read it, or download its SKILL.md and give it to
          any AI. Scripts can list them with <code className="font-mono">GET /api/ai-skills</code>.
        </p>
      </div>
      <Suspense fallback={<TableSkeleton rows={3} />}>
        <SkillList />
      </Suspense>
    </>
  );
}

async function SkillList() {
  await requireUser();
  const skills = await listSkills();
  if (!skills.length) return <p className="text-sm text-muted">No AI skills yet.</p>;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {skills.map((s) => (
        <li key={s.slug}>
          <Link href={`/ai-skills/${s.slug}`} className="block h-full rounded-lg border border-line bg-surface p-4 hover:border-accent">
            <span className="font-mono text-sm font-semibold text-accent">{s.name}</span>
            <p className="mt-1 line-clamp-3 text-sm text-muted">{s.description}</p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
