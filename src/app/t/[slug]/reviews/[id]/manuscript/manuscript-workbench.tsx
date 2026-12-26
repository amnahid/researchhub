"use client";

import { useActionState, useState } from "react";
import {
  MANUSCRIPT_SECTIONS,
  TARGET_VENUE_STATUS_LABELS,
  VENUE_REVIEW_POLICY_LABELS,
} from "@/lib/review-synthesis";
import { useToast } from "@/components/toast";
import { Button, FormMessage } from "@/components/ui";
import {
  addTargetVenue,
  promoteReviewToSubmission,
  saveManuscriptDraft,
} from "./actions";

export function PromoteReviewForm({
  tenantSlug,
  reviewId,
  tenantVenues,
  defaultVenueId,
  includedCount,
}: {
  tenantSlug: string;
  reviewId: string;
  tenantVenues: { id: string; name: string }[];
  defaultVenueId: string;
  includedCount: number;
}) {
  const toast = useToast();
  const [state, formAction, pending] = useActionState(
    async (prev: Parameters<typeof promoteReviewToSubmission>[0], fd: FormData) => {
      const res = await promoteReviewToSubmission(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  return (
    <form action={formAction} className="space-y-3 rounded-md border border-indigo-200 bg-indigo-50/50 p-3">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <FormMessage error={state?.message} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <label htmlFor="promote-venue" className="block text-xs font-medium text-slate-700">
            Target workspace venue (optional)
          </label>
          <select
            id="promote-venue"
            name="venueId"
            defaultValue={defaultVenueId}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          >
            <option value="">Choose later</option>
            {tenantVenues.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? "Promoting..." : "Promote to paper submission"}
        </Button>
      </div>
      <p className="text-xs text-slate-600">
        Creates a drafting submission in the same research group, copies active group members as co-authors, attaches{" "}
        <strong>{includedCount}</strong> included reference{includedCount === 1 ? "" : "s"}, and advances phase to{" "}
        <em>Manuscript</em>.
      </p>
    </form>
  );
}

export function AddTargetVenueForm({
  tenantSlug,
  reviewId,
  tenantVenues,
  venueTypes,
}: {
  tenantSlug: string;
  reviewId: string;
  tenantVenues: { id: string; name: string; type: string }[];
  venueTypes: string[];
}) {
  const toast = useToast();
  const [formKey, setFormKey] = useState(0);
  const [state, formAction, pending] = useActionState(
    async (prev: Parameters<typeof addTargetVenue>[0], fd: FormData) => {
      const res = await addTargetVenue(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) {
        toast.success(res.success);
        setFormKey((k) => k + 1);
      }
      return res;
    },
    undefined,
  );

  return (
    <form key={formKey} action={formAction} className="space-y-3 border-t border-slate-200 pt-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <h3 className="text-sm font-semibold text-slate-900">Add target journal / conference to shortlist</h3>
      <FormMessage error={state?.message} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor="tv-venue-id" className="block text-xs font-medium text-slate-700">
            Link workspace venue (optional)
          </label>
          <select
            id="tv-venue-id"
            name="venueId"
            defaultValue=""
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
          >
            <option value="">Custom venue (not in workspace)</option>
            {tenantVenues.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="tv-name" className="block text-xs font-medium text-slate-700">
            Venue name (inherits if linked)
          </label>
          <input
            id="tv-name"
            type="text"
            name="name"
            placeholder="e.g. IEEE Access, Drones, Robotics and Autonomous Systems"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="tv-type" className="block text-xs font-medium text-slate-700">
            Type
          </label>
          <select
            id="tv-type"
            name="venueType"
            defaultValue={venueTypes[0] ?? "journal"}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
          >
            {venueTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor="tv-accepts" className="block text-xs font-medium text-slate-700">
            Accepts systematic reviews?
          </label>
          <select
            id="tv-accepts"
            name="acceptsReviews"
            defaultValue="unknown"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
          >
            {Object.entries(VENUE_REVIEW_POLICY_LABELS).map(([val, lbl]) => (
              <option key={val} value={val}>
                {lbl}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="tv-status" className="block text-xs font-medium text-slate-700">
            Shortlist status
          </label>
          <select
            id="tv-status"
            name="status"
            defaultValue="candidate"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
          >
            {Object.entries(TARGET_VENUE_STATUS_LABELS).map(([val, lbl]) => (
              <option key={val} value={val}>
                {lbl}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="tv-indexing" className="block text-xs font-medium text-slate-700">
            Indexing status
          </label>
          <input
            id="tv-indexing"
            type="text"
            name="indexingStatus"
            placeholder="e.g. SCIE, Scopus"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="tv-fee" className="block text-xs font-medium text-slate-700">
            Fees / open-access options
          </label>
          <input
            id="tv-fee"
            type="text"
            name="feeNote"
            placeholder="e.g. Hybrid / APC $2,000"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor="tv-scope" className="block text-xs font-medium text-slate-700">
            Scope &amp; audience fit
          </label>
          <input
            id="tv-scope"
            type="text"
            name="scopeFit"
            placeholder="How well does it match?"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="tv-method" className="block text-xs font-medium text-slate-700">
            Methodological expectations
          </label>
          <input
            id="tv-method"
            type="text"
            name="methodExpectations"
            placeholder="e.g. PRISMA 2020 required"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="tv-website" className="block text-xs font-medium text-slate-700">
            Website
          </label>
          <input
            id="tv-website"
            type="url"
            name="website"
            placeholder="https://"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="tv-guidelines" className="block text-xs font-medium text-slate-700">
            Author guidelines URL
          </label>
          <input
            id="tv-guidelines"
            type="url"
            name="authorGuidelinesUrl"
            placeholder="https://"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <label htmlFor="tv-notes" className="block text-xs font-medium text-slate-700">
            Notes
          </label>
          <input
            id="tv-notes"
            type="text"
            name="notes"
            placeholder="Additional verification notes"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? "Adding..." : "Add target venue"}
        </Button>
      </div>
    </form>
  );
}

export function ManuscriptDraftForm({
  tenantSlug,
  reviewId,
  draft,
}: {
  tenantSlug: string;
  reviewId: string;
  draft: Record<string, string | undefined>;
}) {
  const toast = useToast();
  const [state, formAction, pending] = useActionState(
    async (prev: Parameters<typeof saveManuscriptDraft>[0], fd: FormData) => {
      const res = await saveManuscriptDraft(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <FormMessage error={state?.message} />
      {MANUSCRIPT_SECTIONS.map((sec) => (
        <div key={sec.key}>
          <label htmlFor={`ms-${sec.key}`} className="block text-sm font-semibold text-slate-900">
            {sec.heading}
          </label>
          <p className="mt-0.5 text-xs text-slate-500">{sec.prompt}</p>
          <textarea
            id={`ms-${sec.key}`}
            name={sec.key}
            rows={sec.key === "abstract" ? 3 : 4}
            defaultValue={draft[sec.key] ?? ""}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900"
          />
        </div>
      ))}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving..." : "Save manuscript draft"}
        </Button>
      </div>
    </form>
  );
}
