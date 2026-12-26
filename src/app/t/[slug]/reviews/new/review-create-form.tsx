"use client";

import { useActionState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage, SelectField, TextAreaField } from "@/components/ui";
import { FRAMEWORK_LABELS, SCREENING_MODE_LABELS, TITLE_STYLE_LABELS } from "@/lib/review-templates";
import { createReview } from "../actions";

type Props = {
  tenantSlug: string;
  groups: { id: string; name: string }[];
  areas: string[];
  defaultGroupId?: string;
};

export function ReviewCreateForm({ tenantSlug, groups, areas, defaultGroupId }: Props) {
  const [state, formAction, pending] = useActionState(createReview, undefined);
  const v = state?.values;
  useResultToast(state, { inlineErrors: true });

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <FormMessage error={state?.message} />

      <div className="rounded-md border border-indigo-200 bg-indigo-50/60 px-3 py-2 text-xs text-indigo-800">
        Start with the <strong>problem</strong>, not an attractive title. New reviews begin in{" "}
        <strong>Exploratory</strong> phase with the Preliminary (§31) and Topic-Selection (§32) checklists ready.
      </div>

      <SelectField
        label="Research group"
        name="groupId"
        required
        options={groups.map((g) => ({ value: g.id, label: g.name }))}
        defaultValue={v?.groupId ?? defaultGroupId ?? groups[0]?.id ?? ""}
        errors={state?.errors?.groupId}
      />

      <TextAreaField
        label="Core research problem / topic"
        name="topic"
        required
        rows={3}
        placeholder="e.g. Evaluating computationally efficient visual-inertial odometry for resource-constrained UAVs in GPS-denied settings."
        defaultValue={v?.topic}
        errors={state?.errors?.topic}
      />

      <Field
        label="Working title"
        name="title"
        required
        placeholder="e.g. Visual-Inertial Odometry for UAV Navigation: A Systematic Review"
        defaultValue={v?.title}
        hint="Treat this as a working title until you check existing reviews and finalize scope."
        errors={state?.errors?.title}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Title style"
          name="titleStyle"
          options={Object.entries(TITLE_STYLE_LABELS).map(([value, meta]) => ({
            value,
            label: meta.label,
          }))}
          defaultValue={v?.titleStyle ?? "descriptive"}
          errors={state?.errors?.titleStyle}
        />
        <SelectField
          label="Question framework"
          name="frameworkType"
          options={Object.entries(FRAMEWORK_LABELS).map(([value, meta]) => ({
            value,
            label: meta.label,
          }))}
          defaultValue={v?.frameworkType ?? "picoc"}
          errors={state?.errors?.frameworkType}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Screening mode"
          name="screeningMode"
          options={Object.entries(SCREENING_MODE_LABELS).map(([value, meta]) => ({
            value,
            label: meta.label,
          }))}
          defaultValue={v?.screeningMode ?? "single"}
          errors={state?.errors?.screeningMode}
        />
        {areas.length > 0 && (
          <SelectField
            label="Research area (optional)"
            name="researchArea"
            placeholder="None"
            options={areas.map((a) => ({ value: a, label: a }))}
            defaultValue={v?.researchArea ?? ""}
            errors={state?.errors?.researchArea}
          />
        )}
      </div>

      <div className="pt-1">
        <Button type="submit" disabled={pending}>
          {pending ? "Creating review..." : "Create review"}
        </Button>
      </div>
    </form>
  );
}
