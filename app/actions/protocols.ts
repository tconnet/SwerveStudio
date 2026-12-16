"use server";

import { revalidatePath } from "next/cache";
import { ApiError } from "@/lib/api";
import { getCurrentUser, hasRole } from "@/lib/auth";
import { addSeries, createProtocol, deleteBlock, deleteSeries, reorderSeries, saveBlock, updateSeries, updateSettings } from "@/lib/protocols";

// Edits from the Programming Protocol page (/schedule/:channel/protocol). Same rules as the API (lib/protocols.ts).
export type ProtocolState = { ok?: string; error?: string; fieldErrors?: Record<string, string> };

async function run(channel: string, fn: (by: string) => Promise<string>): Promise<ProtocolState> {
  const user = await getCurrentUser();
  if (!user || !hasRole(user, "editor")) return { error: "Editing the programming protocol needs the editor role." };
  try {
    const ok = await fn(user.email);
    revalidatePath(`/schedule/${channel}/protocol`);
    return { ok };
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.details && typeof e.details === "object") return { error: e.message, fieldErrors: e.details as Record<string, string> };
      return { error: typeof e.details === "string" ? `${e.message} ${e.details}` : e.message };
    }
    console.error(e);
    return { error: "Something went wrong saving. Try again." };
  }
}

export async function createProtocolAction(channel: string) {
  return run(channel, async (by) => { await createProtocol(channel, by); return "Protocol created."; });
}

export async function saveSettingsAction(channel: string, values: Record<string, unknown>) {
  return run(channel, async (by) => { await updateSettings(channel, values, by); return "Saved."; });
}

export async function addSeriesAction(channel: string, values: Record<string, unknown>) {
  return run(channel, async (by) => { const s = await addSeries(channel, values, by); return `Added ${s.name}.`; });
}

export async function saveSeriesAction(channel: string, seriesId: string, values: Record<string, unknown>) {
  return run(channel, async (by) => { const s = await updateSeries(channel, seriesId, values, by); return `Saved ${s.name}.`; });
}

export async function deleteSeriesAction(channel: string, seriesId: string) {
  return run(channel, async (by) => { await deleteSeries(channel, seriesId, by); return "Series removed."; });
}

export async function reorderSeriesAction(channel: string, ids: string[]) {
  return run(channel, async (by) => { await reorderSeries(channel, ids, by); return "Order saved."; });
}

export async function saveBlockAction(channel: string, blockId: string | null, values: Record<string, unknown>) {
  return run(channel, async (by) => {
    const b = await saveBlock(channel, blockId, values, by);
    return `${blockId ? "Saved" : "Added"} ${b.name}. The next schedule run applies it from the first allowed change time.`;
  });
}

export async function deleteBlockAction(channel: string, blockId: string) {
  return run(channel, async (by) => { const b = await deleteBlock(channel, blockId, by); return `Removed ${b.name}.`; });
}
