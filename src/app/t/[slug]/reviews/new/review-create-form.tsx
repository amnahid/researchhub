"use client";

import { useActionState, useState } from "react";
import { REVIEW_FEATURE_KEYS, type ReviewFeatureKey } from "@/db/schema";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage, SelectField, TextAreaField, cn } from "@/components/ui";
import {
  FRAMEWORK_LABELS,
  LEAN_REVIEW_FEATURES,
  REVIEW_FEATURE_META,
  REVIEW_FEATURE_PRESETS,
  SCREENING_MODE_LABELS,
  detectReviewFeaturePreset,
  type ResolvedReviewFeatures,
  type ReviewFeaturePresetKey,
} from "@/lib/review-templates";
import { createReview } from "../actions";

type Props = {
  tenantSlug: string;
  groups: { id: string; name: string }[];
  manageableGroupIds: string[];
  areas: string[];
  defaultGroupId?: string;
};

export function ReviewCreateForm({ tenantSlug, groups, manageableGroupIds, areas, defaultGroupId }: Props) {
  const [state, formAction, pending] = useActionState(createReview, undefined);
  const v = state?.values;
  useResultToast(state, { inlineErrors: true });

  const [selectedGroupId, setSelectedGroupId] = useState(v?.groupId ?? defaultGroupId ?? groups[0]?.id ?? "");
  const [selectedFeatures, setSelectedFeatures] = useState<ResolvedReviewFeatures>({ ...LEAN_REVIEW_FEATURES });
  const canConfigure = manageableGroupIds.includes(selectedGroupId);
  const activePreset = detectReviewFeaturePreset(selectedFeatures);

  const toggleFeature = (key: ReviewFeatureKey) => {
    setSelectedFeatures((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="titleStyle" value="descriptive" />
      {canConfigure && <input type="hidden" name="featuresConfigured" value="1" />}
      <FormMessage error={state?.message} />

      <div className="rounded-md border border-indigo-200 bg-indigo-50/60 px-3 py-2 text-xs text-indigo-800">
        Start with the <strong>research problem</strong>. New reviews open with the streamlined SLR workflow; supervisors
        can turn on coaching checklists or advanced modules whenever needed.
      </div>

      <SelectField
        label="Research group"
        name="groupId"
        required
        options={groups.map((g) => ({ value: g.id, label: g.name }))}
        value={selectedGroupId}
        onChange={(e) => setSelectedGroupId(e.target.value)}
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
        hint="Treat this as a working title until you finalize scope."
        errors={state?.errors?.title}
      />

      <div className="grid gap-4 sm:grid-cols-2">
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
      </div>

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

      {canConfigure && (
        <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3.5 space-y-3">
          <div>
            <div className="text-xs font-semibold text-slate-900">Workflow modules (Supervisor configuration)</div>
            <p className="mt-0.5 text-[11px] text-slate-600">
              Choose which optional SLR modules are visible to researchers in this review. You can change this anytime.
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {(Object.entries(REVIEW_FEATURE_PRESETS) as [
              ReviewFeaturePresetKey,
              (typeof REVIEW_FEATURE_PRESETS)[ReviewFeaturePresetKey],
            ][]).map(([key, preset]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedFeatures({ ...preset.features })}
                className={cn(
                  "rounded-md border p-2 text-left transition-colors",
                  activePreset === key
                    ? "border-indigo-400 bg-indigo-50/80 ring-1 ring-indigo-300"
                    : "border-slate-200 bg-surface hover:border-slate-300",
                )}
              >
                <div className="text-xs font-semibold text-slate-900">{preset.label}</div>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-600">{preset.description}</p>
              </button>
            ))}
          </div>

          <details className="text-xs">
            <summary className="cursor-pointer font-medium text-indigo-700">Customize individual modules</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {REVIEW_FEATURE_KEYS.map((key) => {
                const meta = REVIEW_FEATURE_META[key];
                return (
                  <label key={key} className="flex cursor-pointer items-start gap-2 rounded border border-slate-200 bg-surface p-2">
                    <input
                      type="checkbox"
                      name="features"
                      value={key}
                      checked={selectedFeatures[key]}
                      onChange={() => toggleFeature(key)}
                      className="mt-0.5 size-4 shrink-0 accent-indigo-600"
                    />
                    <span>
                      <span className="block font-medium text-slate-900">{meta.label}</span>
                      <span className="block text-[11px] leading-snug text-slate-500">{meta.summary}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </details>

          {/* Keep hidden inputs when <details> is closed? React renders checkboxes inside <details> in the DOM even when closed, so FormData always submits them! */}
        </div>
      )}

      <div className="pt-1">
        <Button type="submit" disabled={pending}>
          {pending ? "Creating review..." : "Create review"}
        </Button>
      </div>
    </form>
  );
}
