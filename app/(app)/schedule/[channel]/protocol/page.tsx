import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ProtocolEditor } from "@/components/protocol/ProtocolEditor";
import { TableSkeleton } from "@/components/ui";
import { hasRole, requireUser } from "@/lib/auth";
import { getProtocol } from "@/lib/protocols";
import { CHANNELS, etDate, isChannel } from "@/lib/schedule-time";

export async function generateMetadata({ params }: PageProps<"/schedule/[channel]/protocol">): Promise<Metadata> {
  const { channel } = await params;
  return { title: isChannel(channel) ? `${CHANNELS[channel].name} programming protocol` : "Programming protocol" };
}

// The channel's programming protocol: the rules Claude follows each night when it builds the schedule
// (fixed blocks, series targets, hard rules). Claude downloads it from GET /api/schedule/protocols/:channel.
export default function ProtocolPage({ params }: PageProps<"/schedule/[channel]/protocol">) {
  return (
    <Suspense fallback={<TableSkeleton rows={12} />}>
      <Protocol params={params} />
    </Suspense>
  );
}

async function Protocol({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (!isChannel(channel)) notFound();
  const user = await requireUser();
  const r = await getProtocol(channel);
  return (
    <ProtocolEditor
      slug={channel}
      channel={r.channel}
      protocol={r.protocol}
      canEdit={hasRole(user, "editor")}
      today={etDate(new Date())}
    />
  );
}
