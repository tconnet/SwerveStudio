import Link from "next/link";
import { notFound } from "next/navigation";
import { getTitle, type TitleSource } from "@/lib/queries";
import { isUuid } from "@/lib/params";
import { Badge, Field, fmtDuration, PageHeader, Section, seasonEpisode } from "./ui";
import { dealLabel } from "@/lib/deals";
import { Suspense } from "react";
import { EditLink } from "./ingest/EditorsOnly";
import { PlatformsBox, TitlePlatforms } from "./TitlePlatforms";
import { PipelinePrototypePanel } from "./PipelinePrototypePanel";

// Awaits params, so it must be rendered inside <Suspense>.
export async function TitleDetailView({ source, params }: { source: TitleSource; params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const t = await getTitle(source, id);
  if (!t) notFound();
  const archived = source === "archived_titles";

  return (
    <>
      <PageHeader
        title={t.title}
        back={archived ? { href: "/titles-tracker/archived", label: "Archived titles" } : { href: "/titles-tracker/titles", label: "Titles" }}
        action={archived ? undefined : <Suspense fallback={null}><EditLink href={`/titles-tracker/titles/${t.id}/edit`} /></Suspense>}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {archived && <Badge tone="warn">Archived</Badge>}
            {t.type && <Badge>{t.type}</Badge>}
            {t.rating && <Badge>{t.rating}</Badge>}
            {seasonEpisode(t.season_number, t.episode_number) && <span className="font-mono text-xs">{seasonEpisode(t.season_number, t.episode_number)}</span>}
          </span>
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Description">
          <Field label="Synopsis">{t.synopsis}</Field>
          <Field label="Short synopsis">{t.short_synopsis}</Field>
          <Field label="Genres">{t.genres.length ? <span className="flex flex-wrap gap-1">{t.genres.map((g) => <Badge key={g} tone="accent">{g}</Badge>)}</span> : null}</Field>
          <Field label="Tags">{t.tags.length ? t.tags.join(", ") : null}</Field>
          <Field label="Main cast">{t.main_cast}</Field>
          <Field label="Previous names">{t.old_titles.length ? <ul className="list-disc pl-4">{t.old_titles.map((o) => <li key={o}>{o}</li>)}</ul> : null}</Field>
        </Section>
        <Section title="Catalog">
          <Field label="Series">{t.series_id && t.series_name ? <Link className="hover:text-accent" href={`/titles-tracker/series/${t.series_id}`}>{t.series_name}</Link> : null}</Field>
          <Field label="Licensor">{t.licensor?.name}</Field>
          <Field label="Release date">{t.release_date}</Field>
          <Field label="Duration">{fmtDuration(t.duration_minutes)}</Field>
          <Field label="Country of origin">{t.country ? `${t.country.name} (${t.country.code})` : null}</Field>
          <Field label="Deal">{t.deal ? dealLabel(t.deal) : null}</Field>
          {archived && <Field label="Archived at">{t.archived_at?.slice(0, 10)}</Field>}
        </Section>
        <Section title="Files">
          <Field label="File path">{t.file_path && <code className="text-xs">{t.file_path}</code>}</Field>
          <Field label="Asset filename">{t.asset_filename && <code className="text-xs">{t.asset_filename}</code>}</Field>
          <Field label="Original video">{t.original_video_filename}</Field>
          <Field label="Original captions">{t.original_captions_filename}</Field>
          <Field label="Original art">{t.original_art_filename}</Field>
          <Field label="Textless art">{t.textless_art_filename}</Field>
          <Field label="Vertical art">{t.vertical_art_filename}</Field>
        </Section>
        <Section title="Distribution">
          <Field label="Sling ID">{t.sling_id && <span className="font-mono">{t.sling_id}</span>}</Field>
          <Field label="Sling category">{t.sling_category}</Field>
          <Field label="TMS ID">{t.tms_id}</Field>
          <Field label="Analytics category">{t.analytics_category}</Field>
          <Field label="Ad breaks">{t.ad_break_frames?.length ? <span className="font-mono text-xs leading-6">{t.ad_break_frames.join(" · ")}</span> : null}</Field>
          <Field label="Title GUID"><span className="font-mono text-xs">{t.id}</span></Field>
        </Section>
      </div>
      {!archived && (
        <div className="mt-4">
          <Suspense fallback={<PlatformsBox><p className="text-sm text-muted">Loading platforms…</p></PlatformsBox>}>
            <TitlePlatforms titleId={t.id} licensorId={t.licensor?.id ?? null} />
          </Suspense>
        </div>
      )}
      {!archived && (
        <div className="mt-4">
          {/* PROTOTYPE ONLY: what the ingest pipeline knows about this title (see docs/ingest-tracker-merge/prototype). */}
          <Suspense fallback={null}>
            <PipelinePrototypePanel titleId={t.id} />
          </Suspense>
        </div>
      )}
    </>
  );
}
