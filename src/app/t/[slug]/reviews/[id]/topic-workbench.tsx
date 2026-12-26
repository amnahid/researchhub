"use client";

import { useActionState, useState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, Card, Field, FormMessage, SelectField, TextAreaField } from "@/components/ui";
import {
  CONTRIBUTION_TYPE_OPTIONS,
  DEBATE_SIGNAL_OPTIONS,
  FRAMEWORK_LABELS,
  TITLE_STYLE_LABELS,
} from "@/lib/review-templates";
import type { LiteratureReview, ReviewFrameworkData, ReviewTopicEvaluation } from "@/db/schema";
import { addResearchQuestion, saveScopeAndFramework, saveTopicAssessment } from "./actions";

export function TopicAssessmentForm({
  tenantSlug,
  review,
}: {
  tenantSlug: string;
  review: LiteratureReview;
}) {
  const [state, formAction, pending] = useActionState(saveTopicAssessment, undefined);
  useResultToast(state, { inlineErrors: true });
  const evalData: ReviewTopicEvaluation = review.topicEvaluation ?? {};
  const v = state?.values;
  const selectedSignals = new Set(evalData.debateSignals ?? []);

  return (
    <form action={formAction} className="space-y-6">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={review.id} />
      <FormMessage error={state?.message} />

      <Card>
        <h2 className="font-semibold text-slate-900">Topic balance &amp; feasibility (§1)</h2>
        <p className="mt-1 text-xs text-slate-500">
          Record why this topic is meaningful, researchable, and manageable. Remember: number of papers is a workload
          planning signal, not a fixed minimum rule.
        </p>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <TextAreaField
            label="Research importance"
            name="importance"
            rows={2}
            defaultValue={v?.importance ?? evalData.importance ?? ""}
            errors={state?.errors?.importance}
          />
          <TextAreaField
            label="Researchability (evidence access)"
            name="researchability"
            rows={2}
            defaultValue={v?.researchability ?? evalData.researchability ?? ""}
            errors={state?.errors?.researchability}
          />
          <TextAreaField
            label="Feasibility (time, skills, resources)"
            name="feasibility"
            rows={2}
            defaultValue={v?.feasibility ?? evalData.feasibility ?? ""}
            errors={state?.errors?.feasibility}
          />
          <TextAreaField
            label="Scope (neither too broad nor narrow)"
            name="scope"
            rows={2}
            defaultValue={v?.scope ?? evalData.scope ?? ""}
            errors={state?.errors?.scope}
          />
          <TextAreaField
            label="Contribution beyond existing reviews"
            name="contributionFit"
            rows={2}
            defaultValue={v?.contributionFit ?? evalData.contributionFit ?? ""}
            errors={state?.errors?.contributionFit}
          />
          <TextAreaField
            label="Personal / lab interest"
            name="interest"
            rows={2}
            defaultValue={v?.interest ?? evalData.interest ?? ""}
            errors={state?.errors?.interest}
          />
        </div>
        <div className="mt-4">
          <TextAreaField
            label="Early search workload note"
            name="workloadNote"
            rows={2}
            placeholder="Distinguish records retrieved vs. screened vs. full texts assessed vs. likely included studies."
            defaultValue={v?.workloadNote ?? evalData.workloadNote ?? ""}
            errors={state?.errors?.workloadNote}
          />
        </div>
      </Card>

      <Card>
        <h2 className="font-semibold text-slate-900">Three exploratory tests &amp; debate signals (§2)</h2>
        <p className="mt-1 text-xs text-slate-500">
          The Grandma test checks clarity (not novelty). The Newspaper test checks real-world context (not an academic
          gap). Citation searching investigates actual scholarly debate.
        </p>

        <div className="mt-4 space-y-4">
          <div className="rounded-md border border-slate-200 p-3">
            <h3 className="text-sm font-semibold text-slate-800">A. Grandma test — explain it simply</h3>
            <div className="mt-2 grid gap-3 md:grid-cols-2">
              <TextAreaField
                label="Technical version"
                name="grandmaTechnical"
                rows={2}
                defaultValue={v?.grandmaTechnical ?? evalData.grandmaTechnical ?? ""}
                errors={state?.errors?.grandmaTechnical}
              />
              <TextAreaField
                label="Plain-language version"
                name="grandmaPlain"
                rows={2}
                defaultValue={v?.grandmaPlain ?? evalData.grandmaPlain ?? ""}
                errors={state?.errors?.grandmaPlain}
              />
            </div>
          </div>

          <div className="rounded-md border border-slate-200 p-3">
            <h3 className="text-sm font-semibold text-slate-800">B. Newspaper test — real-world relevance</h3>
            <div className="mt-2 grid gap-3 md:grid-cols-2">
              <TextAreaField
                label="Real-world need / why it matters"
                name="newspaperNeed"
                rows={2}
                defaultValue={v?.newspaperNeed ?? evalData.newspaperNeed ?? ""}
                errors={state?.errors?.newspaperNeed}
              />
              <TextAreaField
                label="Who or what is affected"
                name="newspaperStakeholders"
                rows={2}
                defaultValue={v?.newspaperStakeholders ?? evalData.newspaperStakeholders ?? ""}
                errors={state?.errors?.newspaperStakeholders}
              />
            </div>
          </div>

          <div className="rounded-md border border-slate-200 p-3">
            <h3 className="text-sm font-semibold text-slate-800">C. Citation-search test — academic discussion</h3>
            <div className="mt-2">
              <TextAreaField
                label="Summary of debates, competing methods, or repeated limitations"
                name="citationSummary"
                rows={2}
                defaultValue={v?.citationSummary ?? evalData.citationSummary ?? ""}
                errors={state?.errors?.citationSummary}
              />
            </div>
            <fieldset className="mt-3">
              <legend className="text-xs font-medium text-slate-700">Observed debate signals</legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {DEBATE_SIGNAL_OPTIONS.map((sig) => (
                  <label key={sig.key} className="flex items-start gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      name="debateSignals"
                      value={sig.key}
                      defaultChecked={selectedSignals.has(sig.key)}
                      className="mt-0.5 size-4 accent-indigo-600"
                    />
                    <span>{sig.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        </div>

        <div className="mt-4">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving assessment..." : "Save topic assessment"}
          </Button>
        </div>
      </Card>
    </form>
  );
}

export function ScopeFrameworkForm({
  tenantSlug,
  review,
  areas,
}: {
  tenantSlug: string;
  review: LiteratureReview;
  areas: string[];
}) {
  const [state, formAction, pending] = useActionState(saveScopeAndFramework, undefined);
  useResultToast(state, { inlineErrors: true });
  const fw: ReviewFrameworkData = review.frameworkData ?? {};
  const v = state?.values;
  const [framework, setFramework] = useState(v?.frameworkType ?? review.frameworkType);
  const selectedContributions = new Set(review.contributionTypes ?? []);
  const areaOptions =
    review.researchArea && !areas.includes(review.researchArea) ? [...areas, review.researchArea] : areas;

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={review.id} />
      <FormMessage error={state?.message} />

      <div className="grid gap-4 md:grid-cols-2">
        <Field
          label="Working title"
          name="title"
          required
          defaultValue={v?.title ?? review.title}
          errors={state?.errors?.title}
        />
        <SelectField
          label="Title style"
          name="titleStyle"
          options={Object.entries(TITLE_STYLE_LABELS).map(([value, meta]) => ({
            value,
            label: meta.label,
          }))}
          defaultValue={v?.titleStyle ?? review.titleStyle}
          errors={state?.errors?.titleStyle}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className={areas.length > 0 || review.researchArea ? "md:col-span-2" : "md:col-span-3"}>
          <TextAreaField
            label="Core research problem / topic"
            name="topic"
            required
            rows={2}
            defaultValue={v?.topic ?? review.topic}
            errors={state?.errors?.topic}
          />
        </div>
        {(areas.length > 0 || review.researchArea) && (
          <SelectField
            label="Research area"
            name="researchArea"
            placeholder="None"
            options={areaOptions.map((a) => ({ value: a, label: a }))}
            defaultValue={v?.researchArea ?? review.researchArea ?? ""}
            errors={state?.errors?.researchArea}
          />
        )}
      </div>

      <div className="rounded-md border border-slate-200 p-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Question framework (§3)"
            name="frameworkType"
            options={Object.entries(FRAMEWORK_LABELS).map(([value, meta]) => ({
              value,
              label: meta.label,
            }))}
            value={framework}
            onChange={(e) => setFramework(e.target.value as typeof framework)}
            hint={FRAMEWORK_LABELS[framework as keyof typeof FRAMEWORK_LABELS]?.summary}
            errors={state?.errors?.frameworkType}
          />
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {framework === "picoc" && (
            <>
              <TextAreaField label="P — Population" name="population" rows={2} defaultValue={v?.population ?? fw.population ?? ""} />
              <TextAreaField label="I — Intervention" name="intervention" rows={2} defaultValue={v?.intervention ?? fw.intervention ?? ""} />
              <TextAreaField label="C — Comparison" name="comparison" rows={2} defaultValue={v?.comparison ?? fw.comparison ?? ""} />
              <TextAreaField label="O — Outcome" name="outcome" rows={2} defaultValue={v?.outcome ?? fw.outcome ?? ""} />
              <TextAreaField label="C — Context" name="context" rows={2} defaultValue={v?.context ?? fw.context ?? ""} className="md:col-span-2" />
            </>
          )}
          {framework === "pcc" && (
            <>
              <TextAreaField label="P — Population" name="population" rows={2} defaultValue={v?.population ?? fw.population ?? ""} />
              <TextAreaField label="C — Concept" name="concept" rows={2} defaultValue={v?.concept ?? fw.concept ?? ""} />
              <TextAreaField label="C — Context" name="context" rows={2} defaultValue={v?.context ?? fw.context ?? ""} className="md:col-span-2" />
            </>
          )}
          {framework === "custom" && (
            <TextAreaField
              label="Custom scope dimensions"
              name="customNotes"
              rows={3}
              defaultValue={v?.customNotes ?? fw.customNotes ?? ""}
              className="md:col-span-2"
            />
          )}
          <Field
            label="Study design extension (optional)"
            name="studyDesign"
            placeholder="e.g. Simulation, hardware implementation, real-world flight"
            defaultValue={v?.studyDesign ?? fw.studyDesign ?? ""}
          />
          <Field
            label="Time period extension (optional)"
            name="timePeriod"
            placeholder="e.g. 2018–2026"
            defaultValue={v?.timePeriod ?? fw.timePeriod ?? ""}
          />
        </div>
      </div>

      <TextAreaField
        label="Review objective (§5)"
        name="objective"
        rows={2}
        placeholder="To systematically characterize and compare…"
        defaultValue={v?.objective ?? review.objective ?? ""}
        errors={state?.errors?.objective}
      />

      <TextAreaField
        label="Intended contribution (§4): My review will contribute to the existing literature by…"
        name="intendedContribution"
        rows={2}
        defaultValue={v?.intendedContribution ?? review.intendedContribution ?? ""}
        errors={state?.errors?.intendedContribution}
      />

      <fieldset>
        <legend className="text-xs font-medium text-slate-700">Contribution types</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {CONTRIBUTION_TYPE_OPTIONS.map((opt) => (
            <label key={opt.key} className="flex items-start gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                name="contributionTypes"
                value={opt.key}
                defaultChecked={selectedContributions.has(opt.key)}
                className="mt-0.5 size-4 accent-indigo-600"
              />
              <span>{opt.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {review.protocolLockedAt && (
        <TextAreaField
          label="Amendment rationale (required — protocol is locked)"
          name="changeRationale"
          required
          rows={2}
          placeholder="Explain why scope or framework is changing after the protocol lock."
          errors={state?.errors?.changeRationale}
        />
      )}

      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : "Save scope & framework"}
      </Button>
    </form>
  );
}

export function AddResearchQuestionForm({
  tenantSlug,
  reviewId,
  nextCode,
  isLocked,
}: {
  tenantSlug: string;
  reviewId: string;
  nextCode: string;
  isLocked: boolean;
}) {
  const [state, formAction, pending] = useActionState(addResearchQuestion, undefined);
  useResultToast(state, { inlineErrors: true });

  return (
    <form action={formAction} key={state?.success} className="space-y-3 border-t border-slate-100 pt-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <FormMessage error={state?.message} />
      <div className="grid gap-3 sm:grid-cols-4">
        <Field
          label="Code"
          name="code"
          placeholder={nextCode}
          defaultValue={state?.values?.code ?? ""}
          errors={state?.errors?.code}
        />
        <div className="sm:col-span-3">
          <Field
            label="Research question"
            name="question"
            required
            placeholder="What approaches are used and how are their trade-offs evaluated?"
            defaultValue={state?.values?.question ?? ""}
            errors={state?.errors?.question}
          />
        </div>
      </div>
      {isLocked && (
        <Field
          label="Amendment rationale (required — protocol is locked)"
          name="changeRationale"
          required
          placeholder="Why is this RQ being added post-lock?"
          errors={state?.errors?.changeRationale}
        />
      )}
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? "Adding..." : "Add research question"}
      </Button>
    </form>
  );
}
