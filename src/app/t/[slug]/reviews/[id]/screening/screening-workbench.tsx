"use client";

import { useActionState, useState } from "react";
import { useToast } from "@/components/toast";
import { Button, FormMessage, SelectField } from "@/components/ui";
import { castScreeningVote, resolveScreeningConflict } from "./actions";

type CriterionOption = { id: string; code: string; description: string };
type RqOption = { id: string; code: string; question: string };

export function ScreeningVoteForm({
  tenantSlug,
  reviewId,
  studyId,
  paperCode,
  stage,
  exclusionCriteria,
  researchQuestions,
  existingVote,
  existingRqIds,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  paperCode: string;
  stage: "title_abstract" | "full_text";
  exclusionCriteria: CriterionOption[];
  researchQuestions: RqOption[];
  existingVote: { vote: "include" | "exclude" | "maybe"; criterionId: string | null; reason: string | null } | null;
  existingRqIds: string[];
}) {
  const toast = useToast();
  const [state, formAction, pending] = useActionState(async (prev: Parameters<typeof castScreeningVote>[0], formData: FormData) => {
    const res = await castScreeningVote(prev, formData);
    if (res?.message) toast.error(res.message);
    else if (res?.success) toast.success(res.success);
    return res;
  }, undefined);
  const [showExcludeFields, setShowExcludeFields] = useState(
    Boolean(existingVote?.criterionId || existingVote?.reason || existingVote?.vote === "exclude"),
  );
  const selectedRqs = new Set(existingRqIds);

  return (
    <form action={formAction} className="mt-3 space-y-3 rounded-md border border-slate-200 bg-slate-50/70 p-3">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="studyId" value={studyId} />
      <input type="hidden" name="stage" value={stage} />
      <FormMessage error={state?.message} />

      {stage === "full_text" && researchQuestions.length > 0 && (
        <fieldset>
          <legend className="text-xs font-medium text-slate-700">Which RQs does {paperCode} answer if included? (§10)</legend>
          <div className="mt-1.5 flex flex-wrap gap-3">
            {researchQuestions.map((rq) => (
              <label key={rq.id} className="flex items-center gap-1.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  name="rqIds"
                  value={rq.id}
                  defaultChecked={selectedRqs.has(rq.id)}
                  className="size-3.5 accent-indigo-600"
                />
                <span>{rq.code}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {(stage === "full_text" || showExcludeFields) && (
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            id={`vote-ec-${studyId}-${stage}`}
            label={stage === "full_text" ? "Exclusion criterion (required to exclude)" : "Exclusion criterion (optional)"}
            name="criterionId"
            placeholder="None selected"
            defaultValue={existingVote?.criterionId ?? ""}
            options={exclusionCriteria.map((c) => ({ value: c.id, label: `${c.code}: ${c.description.slice(0, 60)}` }))}
          />
          <div>
            <label htmlFor={`vote-reason-${studyId}-${stage}`} className="block text-sm font-medium text-slate-700">
              Exclusion / decision note
            </label>
            <input
              id={`vote-reason-${studyId}-${stage}`}
              type="text"
              name="reason"
              defaultValue={existingVote?.reason ?? ""}
              placeholder={stage === "full_text" ? "Required if no EC selected" : "Optional rationale"}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs"
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          name="vote"
          value="include"
          disabled={pending}
          className="bg-emerald-600 px-3 py-1.5 text-xs hover:bg-emerald-700"
        >
          {stage === "full_text" ? "Include" : "Include → Full-text"}
        </Button>
        <Button
          type="submit"
          name="vote"
          value="maybe"
          variant="secondary"
          disabled={pending}
          className="px-3 py-1.5 text-xs"
        >
          Maybe
        </Button>
        <Button
          type="submit"
          name="vote"
          value="exclude"
          variant="danger"
          disabled={pending}
          className="px-3 py-1.5 text-xs"
        >
          Exclude
        </Button>
        {stage === "title_abstract" && (
          <button
            type="button"
            onClick={() => setShowExcludeFields((v) => !v)}
            className="text-xs font-medium text-slate-600 underline hover:text-slate-900"
          >
            {showExcludeFields ? "Hide reason fields" : "Add exclusion criterion / note"}
          </button>
        )}
        {existingVote && (
          <span className="ml-auto text-xs text-slate-600">
            Your vote: <strong className="capitalize">{existingVote.vote}</strong>
          </span>
        )}
      </div>
    </form>
  );
}

export function ConflictResolveForm({
  tenantSlug,
  reviewId,
  studyId,
  stage,
  exclusionCriteria,
  researchQuestions,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  stage: "title_abstract" | "full_text";
  exclusionCriteria: CriterionOption[];
  researchQuestions: RqOption[];
}) {
  const toast = useToast();
  const [state, formAction, pending] = useActionState(async (prev: Parameters<typeof resolveScreeningConflict>[0], formData: FormData) => {
    const res = await resolveScreeningConflict(prev, formData);
    if (res?.message) toast.error(res.message);
    else if (res?.success) toast.success(res.success);
    return res;
  }, undefined);

  return (
    <form action={formAction} className="mt-3 space-y-3 rounded-md border border-amber-200 bg-amber-50/50 p-3">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="studyId" value={studyId} />
      <FormMessage error={state?.message} />

      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField
          id={`resolve-action-${studyId}`}
          label="Final decision"
          name="resolution"
          defaultValue={stage === "title_abstract" ? "advance_ft" : "included"}
          options={
            stage === "title_abstract"
              ? [
                  { value: "advance_ft", label: "Advance to full-text" },
                  { value: "excluded_ta", label: "Exclude at title/abstract" },
                  { value: "background_only", label: "Background only" },
                ]
              : [
                  { value: "included", label: "Include in review" },
                  { value: "excluded_ft", label: "Exclude at full-text" },
                  { value: "background_only", label: "Background only" },
                ]
          }
        />
        <SelectField
          id={`resolve-ec-${studyId}`}
          label="Exclusion criterion (if excluding)"
          name="criterionId"
          placeholder="None"
          options={exclusionCriteria.map((c) => ({ value: c.id, label: `${c.code}: ${c.description.slice(0, 50)}` }))}
        />
        <div>
          <label htmlFor={`resolve-reason-${studyId}`} className="block text-sm font-medium text-slate-700">
            Resolution note
          </label>
          <input
            id={`resolve-reason-${studyId}`}
            type="text"
            name="reason"
            placeholder="Tie-break rationale"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs"
          />
        </div>
      </div>

      {stage === "full_text" && researchQuestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
          <span className="font-medium">RQs if included:</span>
          {researchQuestions.map((rq) => (
            <label key={rq.id} className="flex items-center gap-1">
              <input type="checkbox" name="rqIds" value={rq.id} className="size-3.5 accent-indigo-600" />
              <span>{rq.code}</span>
            </label>
          ))}
        </div>
      )}

      <Button type="submit" disabled={pending} className="px-3 py-1.5 text-xs">
        {pending ? "Resolving..." : "Resolve conflict"}
      </Button>
    </form>
  );
}
