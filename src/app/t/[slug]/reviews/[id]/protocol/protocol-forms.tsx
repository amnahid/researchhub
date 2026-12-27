"use client";

import { useActionState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage, SelectField, TextAreaField } from "@/components/ui";
import { SCREENING_MODE_LABELS } from "@/lib/review-templates";
import type { LiteratureReview } from "@/db/schema";
import { addCriterion, saveProtocolDetails } from "../actions";

export function ProtocolDetailsForm({ tenantSlug, review }: { tenantSlug: string; review: LiteratureReview }) {
  const [state, formAction, pending] = useActionState(saveProtocolDetails, undefined);
  useResultToast(state, { inlineErrors: true });
  const v = state?.values;

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={review.id} />
      <FormMessage error={state?.message} />

      <div className="grid gap-4 md:grid-cols-3">
        <SelectField
          label="Screening mode (§22)"
          name="screeningMode"
          options={Object.entries(SCREENING_MODE_LABELS).map(([value, meta]) => ({
            value,
            label: meta.label,
          }))}
          defaultValue={v?.screeningMode ?? review.screeningMode}
          hint={SCREENING_MODE_LABELS[review.screeningMode]?.hint}
          errors={state?.errors?.screeningMode}
        />
        <Field
          label="Registry (optional)"
          name="registryName"
          placeholder="e.g. OSF Registries"
          defaultValue={v?.registryName ?? review.registryName ?? ""}
          hint="PROSPERO is primarily for health/social-care reviews."
          errors={state?.errors?.registryName}
        />
        <Field
          label="Registration ID"
          name="registryId"
          defaultValue={v?.registryId ?? review.registryId ?? ""}
          errors={state?.errors?.registryId}
        />
        <Field
          label="Registry URL (optional)"
          name="registryUrl"
          type="url"
          placeholder="https://osf.io/..."
          defaultValue={v?.registryUrl ?? review.registryUrl ?? ""}
          errors={state?.errors?.registryUrl}
        />
      </div>

      <TextAreaField
        label="Search strategy notes (§20–21)"
        name="searchStrategyNotes"
        rows={3}
        placeholder="Planned databases (IEEE Xplore, Scopus, Web of Science, ScienceDirect), concept terms, pilot checks..."
        defaultValue={v?.searchStrategyNotes ?? review.searchStrategyNotes ?? ""}
        errors={state?.errors?.searchStrategyNotes}
      />

      <div className="grid gap-4 md:grid-cols-2">
        <TextAreaField
          label="Quality appraisal plan (§25)"
          name="qualityPlan"
          rows={3}
          placeholder="Predefine your study-quality criteria before seeing the results."
          defaultValue={v?.qualityPlan ?? review.qualityPlan ?? ""}
          errors={state?.errors?.qualityPlan}
        />
        <TextAreaField
          label="Synthesis plan (§26)"
          name="synthesisPlan"
          rows={3}
          placeholder="Taxonomy, structured narrative synthesis, or meta-analysis eligibility criteria."
          defaultValue={v?.synthesisPlan ?? review.synthesisPlan ?? ""}
          errors={state?.errors?.synthesisPlan}
        />
      </div>

      {review.protocolLockedAt && (
        <TextAreaField
          id="protocol-changeRationale"
          label="Amendment rationale (required — protocol is locked)"
          name="changeRationale"
          defaultValue={state?.values?.changeRationale ?? ""}
          required
          rows={2}
          placeholder="Explain why protocol details are being amended after lock."
          errors={state?.errors?.changeRationale}
        />
      )}

      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : "Save protocol details"}
      </Button>
    </form>
  );
}

export function AddCriterionForm({
  tenantSlug,
  reviewId,
  kind,
  nextCode,
  isLocked,
}: {
  tenantSlug: string;
  reviewId: string;
  kind: "inclusion" | "exclusion";
  nextCode: string;
  isLocked: boolean;
}) {
  const [state, formAction, pending] = useActionState(addCriterion, undefined);
  useResultToast(state, { inlineErrors: true });

  return (
    <form action={formAction} key={state?.success} className="space-y-3 border-t border-slate-100 pt-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="kind" value={kind} />
      <FormMessage error={state?.message} />
      <div className="grid gap-3 sm:grid-cols-4">
        <Field
          id={`${kind}-code`}
          label="Code"
          name="code"
          placeholder={nextCode}
          defaultValue={state?.values?.code ?? ""}
          errors={state?.errors?.code}
        />
        <div className="sm:col-span-3">
          <Field
            id={`${kind}-description`}
            label={kind === "inclusion" ? "Inclusion criterion" : "Exclusion criterion"}
            name="description"
            required
            placeholder={
              kind === "inclusion"
                ? "e.g. Evaluates visual-inertial state estimation for UAVs or aerial robots"
                : "e.g. Editorials, blogs, or studies outside the predefined period"
            }
            defaultValue={state?.values?.description ?? ""}
            errors={state?.errors?.description}
          />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          id={`${kind}-domain`}
          name="domain"
          label="Eligibility domain"
          placeholder="Population, language, study design…"
          defaultValue={state?.values?.domain ?? ""}
          errors={state?.errors?.domain}
        />
        <SelectField
          id={`${kind}-stage`}
          name="applicability"
          label="Applies at"
          options={["Both stages", "Title and abstract", "Full text"].map((value) => ({ value, label: value }))}
          defaultValue={state?.values?.applicability ?? "Both stages"}
        />
      </div>
      {isLocked && (
        <Field
          id={`${kind}-changeRationale`}
          label="Amendment rationale (required — protocol is locked)"
          name="changeRationale"
          defaultValue={state?.values?.changeRationale ?? ""}
          required
          placeholder="Explain why this criterion is being added after lock."
          errors={state?.errors?.changeRationale}
        />
      )}
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? "Adding..." : `Add ${kind === "inclusion" ? "IC" : "EC"}`}
      </Button>
    </form>
  );
}
