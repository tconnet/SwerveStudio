import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Markdown } from "@/components/Markdown";
import { TableSkeleton } from "@/components/ui";
import { getSkill } from "@/lib/ai-skills";
import { requireUser } from "@/lib/auth";

export async function generateMetadata({ params }: PageProps<"/ai-skills/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  return { title: `${slug} · AI skills` };
}

// One AI skill: its SKILL.md, shown as a page, with a download button.
export default function AiSkillPage({ params }: PageProps<"/ai-skills/[slug]">) {
  return (
    <Suspense fallback={<TableSkeleton rows={10} />}>
      <Skill params={params} />
    </Suspense>
  );
}

async function Skill({ params }: { params: Promise<{ slug: string }> }) {
  await requireUser();
  const { slug } = await params;
  const skill = await getSkill(slug);
  if (!skill) notFound();
  return (
    <div className="space-y-6">
      <Link href="/ai-skills" className="text-sm text-muted hover:text-foreground">← AI skills</Link>
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
        <div className="max-w-3xl space-y-1">
          <h1 className="font-mono text-2xl font-semibold tracking-tight">{skill.name}</h1>
          <p className="text-sm text-muted">{skill.description}</p>
        </div>
        <a href={`/api/ai-skills/${skill.slug}?download=1`} download className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90">
          Download SKILL.md
        </a>
      </header>
      <Markdown source={skill.body} />
    </div>
  );
}
