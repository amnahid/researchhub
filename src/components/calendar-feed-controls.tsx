// Per-tenant private .ics calendar feed controls (used on /t/[slug]/calendar).
"use client";

import { useActionState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, FormMessage } from "@/components/ui";
import type { FormState } from "@/lib/form-state";

export type CalendarFeedState = (FormState & { url?: string }) | undefined;

export function CalendarFeedControls({
  tenantSlug,
  active,
  createAction,
  revokeAction,
}: {
  tenantSlug: string;
  active: boolean;
  createAction: (prev: CalendarFeedState, formData: FormData) => Promise<CalendarFeedState>;
  revokeAction: (prev: CalendarFeedState, formData: FormData) => Promise<CalendarFeedState>;
}) {
  const [created, runCreate, creating] = useActionState<CalendarFeedState, FormData>(createAction, undefined);
  const [revoked, runRevoke, revoking] = useActionState<CalendarFeedState, FormData>(revokeAction, undefined);
  useResultToast(created, { inlineErrors: true });
  useResultToast(revoked, { inlineErrors: true });
  const url = created?.url && !revoked ? created.url : null;

  return (
    <div className="space-y-3">
      {url && (
        <div>
          <label htmlFor="calendar-url" className="text-sm font-medium text-slate-700">
            Your calendar link (shown only now: copy it)
          </label>
          <input
            id="calendar-url"
            readOnly
            value={url}
            onFocus={(e) => e.currentTarget.select()}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900"
          />
        </div>
      )}
      <FormMessage error={created?.message ?? revoked?.message} />
      <div className="flex flex-wrap gap-2">
        <form action={runCreate}>
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <Button type="submit" variant="secondary" disabled={creating}>
            {active || url ? "Make a new link" : "Make my calendar link"}
          </Button>
        </form>
        {(active || url) && (
          <form action={runRevoke}>
            <input type="hidden" name="tenantSlug" value={tenantSlug} />
            <Button type="submit" variant="secondary" disabled={revoking} className="text-rose-700">
              Turn off the link
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
