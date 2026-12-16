"use client";

import { useActionState } from "react";
import { validateFrequencyProgram, type StatusState } from "@/app/actions/platforms";

// "Validate program" on a title whose Frequency program was created: an operator confirms it after checking it.
// formId: the form's id, so an "ad_breaks" input elsewhere (QC programs page) can belong to it via form={formId}.
export function ValidateProgram({ titleId, formId }: { titleId: string; formId?: string }) {
  const [state, action, pending] = useActionState<StatusState, FormData>(validateFrequencyProgram.bind(null, titleId), {});
  return (
    <form id={formId} action={action} className="flex flex-wrap items-center justify-end gap-2">
      <button type="submit" disabled={pending} className="rounded-md bg-accent px-3 py-1 text-sm font-medium whitespace-nowrap text-white hover:opacity-90 disabled:opacity-60">
        {pending ? "Validating…" : "Validate program"}
      </button>
      {state.error && <span className="text-xs text-red-600">{state.error}</span>}
      {state.ok && <span className="text-xs text-muted">{state.ok}</span>}
    </form>
  );
}
