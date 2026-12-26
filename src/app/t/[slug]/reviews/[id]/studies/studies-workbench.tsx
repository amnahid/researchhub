"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { normalizeDoi } from "@/lib/bibtex";
import {
  DISCOVERY_METHOD_LABELS,
  EXTRACTION_FIELD_TYPE_LABELS,
  EXTRACTION_TEMPLATES,
  EXTRACTION_VALUE_STATUS_LABELS,
  READING_PASS_META,
  READING_STATUS_LABELS,
  RELEVANCE_LABELS,
  type ExtractionFieldType,
  type ExtractionValueStatus,
  type StudyRelevanceLevel,
} from "@/lib/extraction-templates";
import { useToast } from "@/components/toast";
import { Button, Card, FormMessage, cn } from "@/components/ui";
import {
  addExtractionField,
  applyExtractionTemplate,
  deleteStudyPdf,
  saveStudyExtractionBatch,
  updateStudyReadingAndGaps,
  uploadStudyPdf,
} from "./actions";

export type FieldRow = {
  id: string;
  key: string;
  label: string;
  readingPass: number;
  fieldType: ExtractionFieldType;
  options: string[];
  isStarter: boolean;
  isComparisonContext: boolean;
  rqId: string | null;
  position: number;
};

export type ExtractionValueRow = {
  fieldId: string;
  status: ExtractionValueStatus;
  value: string | null;
  unit: string | null;
  conditionNote: string | null;
  sourceLocation: string | null;
  isPilot: boolean;
};

export type StudyOption = {
  id: string;
  paperCode: string;
  title: string;
};

export type StudyDetail = {
  id: string;
  paperCode: string;
  pool: string;
  finalDecision: string;
  title: string;
  authors: string | null;
  year: number | null;
  venue: string | null;
  doi: string | null;
  abstract: string | null;
  readingStatus: string;
  passCompleted: number;
  discoveryMethod: string;
  seededFromStudyId: string | null;
  relevance: StudyRelevanceLevel | null;
  relevanceReason: string | null;
  authorsLimitations: string | null;
  futureWork: string | null;
  criticalObservation: string | null;
  debateEvidence: string | null;
  potentialGap: string | null;
  supportingPapersNote: string | null;
  rqIds: string[];
  pdfFileName: string | null;
  pdfUploadedById: string | null;
};

export function SchemaManagerDetails({
  fieldCount,
  initialOpen,
  children,
}: {
  fieldCount: number;
  initialOpen: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(initialOpen);
  return (
    <details
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      className="rounded-lg border border-slate-200 bg-surface p-4 shadow-xs"
    >
      <summary className="cursor-pointer text-sm font-semibold text-slate-900">
        Manage extraction schema ({fieldCount} field{fieldCount === 1 ? "" : "s"})
      </summary>
      <div className="mt-4 space-y-4">{children}</div>
    </details>
  );
}

export function ExtractionTemplateForm({
  tenantSlug,
  reviewId,
  currentTemplate,
}: {
  tenantSlug: string;
  reviewId: string;
  currentTemplate: string | null;
}) {
  const toast = useToast();
  const [state, formAction, pending] = useActionState(
    async (prev: Parameters<typeof applyExtractionTemplate>[0], fd: FormData) => {
      const res = await applyExtractionTemplate(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <FormMessage error={state?.message} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-60 flex-1">
          <label htmlFor="tpl-select" className="block text-sm font-medium text-slate-700">
            Domain extraction template
          </label>
          <select
            id="tpl-select"
            name="templateId"
            defaultValue={currentTemplate ?? "general_cs"}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs"
          >
            {EXTRACTION_TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.fields.length} fields)
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? "Applying..." : "Apply template"}
        </Button>
      </div>
      <p className="text-xs text-slate-500">
        Applying a template adds missing fields without deleting existing columns or extracted data.
      </p>
    </form>
  );
}

export function AddExtractionFieldForm({
  tenantSlug,
  reviewId,
  researchQuestions,
}: {
  tenantSlug: string;
  reviewId: string;
  researchQuestions: { id: string; code: string; question: string }[];
}) {
  const toast = useToast();
  const [fieldType, setFieldType] = useState<ExtractionFieldType>("text");
  const [state, formAction, pending] = useActionState(
    async (prev: Parameters<typeof addExtractionField>[0], fd: FormData) => {
      const res = await addExtractionField(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  return (
    <form action={formAction} className="space-y-3 border-t border-slate-200 pt-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <h3 className="text-sm font-semibold text-slate-900">Add custom extraction field</h3>
      <FormMessage error={state?.message} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label htmlFor="field-label" className="block text-xs font-medium text-slate-700">
            Field label
          </label>
          <input
            id="field-label"
            type="text"
            name="label"
            required
            placeholder="e.g. Open-source code?"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900 shadow-xs"
          />
        </div>
        <div>
          <label htmlFor="field-pass" className="block text-xs font-medium text-slate-700">
            Reading pass
          </label>
          <select
            id="field-pass"
            name="readingPass"
            defaultValue="2"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900 shadow-xs"
          >
            <option value="1">Pass 1 (Abstract &amp; Intro)</option>
            <option value="2">Pass 2 (Methodology)</option>
            <option value="3">Pass 3 (Results &amp; Discussion)</option>
            <option value="4">Pass 4 (Critical Analysis)</option>
          </select>
        </div>
        <div>
          <label htmlFor="field-type" className="block text-xs font-medium text-slate-700">
            Type
          </label>
          <select
            id="field-type"
            name="fieldType"
            value={fieldType}
            onChange={(e) => setFieldType(e.target.value as ExtractionFieldType)}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900 shadow-xs"
          >
            {Object.entries(EXTRACTION_FIELD_TYPE_LABELS).map(([val, lbl]) => (
              <option key={val} value={val}>
                {lbl}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {(fieldType === "select" || fieldType === "multi_select") && (
          <div>
            <label htmlFor="field-options" className="block text-xs font-medium text-slate-700">
              Options (comma-separated)
            </label>
            <input
              id="field-options"
              type="text"
              name="optionsRaw"
              required
              placeholder="Yes, Partial, No"
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900 shadow-xs"
            />
          </div>
        )}
        <div>
          <label htmlFor="field-rq" className="block text-xs font-medium text-slate-700">
            Linked RQ (optional)
          </label>
          <select
            id="field-rq"
            name="rqId"
            defaultValue=""
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900 shadow-xs"
          >
            <option value="">None</option>
            {researchQuestions.map((rq) => (
              <option key={rq.id} value={rq.id}>
                {rq.code}: {rq.question.slice(0, 60)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700">
        <label className="flex items-center gap-1.5">
          <input id="field-starter" type="checkbox" name="isStarter" value="1" className="size-3.5 accent-indigo-600" />
          Include in Starter mode (§17)
        </label>
        <label className="flex items-center gap-1.5">
          <input
            id="field-context"
            type="checkbox"
            name="isComparisonContext"
            value="1"
            className="size-3.5 accent-indigo-600"
          />
          Comparability context column (dataset/hardware/metric)
        </label>
        <Button type="submit" variant="secondary" disabled={pending} className="ml-auto">
          {pending ? "Adding..." : "Add field"}
        </Button>
      </div>
    </form>
  );
}

export function StudyFourPassReader({
  tenantSlug,
  reviewId,
  currentUserId,
  canManage,
  canContribute = true,
  closeHref,
  study,
  otherStudies,
  researchQuestions,
  fields,
  values,
}: {
  tenantSlug: string;
  reviewId: string;
  currentUserId: string;
  canManage: boolean;
  canContribute?: boolean;
  closeHref: string;
  study: StudyDetail;
  otherStudies: StudyOption[];
  researchQuestions: { id: string; code: string; question: string }[];
  fields: FieldRow[];
  values: ExtractionValueRow[];
}) {
  const toast = useToast();
  const [pdfState, pdfAction, pdfPending] = useActionState(
    async (prev: Parameters<typeof uploadStudyPdf>[0], fd: FormData) => {
      const res = await uploadStudyPdf(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );
  const [delPdfState, delPdfAction, delPdfPending] = useActionState(
    async (_prev: unknown, fd: FormData) => {
      const res = await deleteStudyPdf(fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );
  const [activePass, setActivePass] = useState<1 | 2 | 3 | 4>(
    (Math.min(4, Math.max(1, study.passCompleted + 1)) as 1 | 2 | 3 | 4) || 1,
  );
  const [showAllFields, setShowAllFields] = useState(false);

  const [metaState, metaAction, metaPending] = useActionState(
    async (prev: Parameters<typeof updateStudyReadingAndGaps>[0], fd: FormData) => {
      const res = await updateStudyReadingAndGaps(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  const [isExtractionDirty, setIsExtractionDirty] = useState(false);

  const [extState, extAction, extPending] = useActionState(
    async (prev: Parameters<typeof saveStudyExtractionBatch>[0], fd: FormData) => {
      const res = await saveStudyExtractionBatch(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) {
        toast.success(res.success);
        setIsExtractionDirty(false);
      }
      return res;
    },
    undefined,
  );

  const valueByField = new Map(values.map((v) => [v.fieldId, v]));
  const rqCodeById = new Map(researchQuestions.map((r) => [r.id, r.code]));
  const selectedRqs = new Set(study.rqIds);
  const passMeta = READING_PASS_META[activePass];

  const [statuses, setStatuses] = useState<Record<string, ExtractionValueStatus>>(() => {
    const out: Record<string, ExtractionValueStatus> = {};
    for (const f of fields) {
      out[f.id] = valueByField.get(f.id)?.status ?? "empty";
    }
    return out;
  });

  const shownFields = showAllFields ? fields : fields.filter((f) => f.readingPass === activePass);

  return (
    <Card className="border-indigo-200 ring-1 ring-indigo-100">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700">
              {study.paperCode}
            </code>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
              {study.pool}
            </span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
              Pass {study.passCompleted}/4
            </span>
          </div>
          <h2 className="mt-1.5 text-lg font-semibold text-slate-900">{study.title}</h2>
          <p className="mt-0.5 text-xs text-slate-600">
            {[study.authors, study.venue, study.year].filter(Boolean).join(" · ")}
            {study.doi && (
              <>
                {" · "}
                <a
                  href={`https://doi.org/${normalizeDoi(study.doi) ?? study.doi}`}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="text-indigo-600 hover:underline"
                >
                  doi:{normalizeDoi(study.doi) ?? study.doi}
                </a>
              </>
            )}
          </p>
          {study.abstract && (
            <p className="mt-2 rounded bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-700">
              {study.abstract}
            </p>
          )}
        </div>
        <Link
          href={closeHref}
          className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Close reader
        </Link>
      </div>

      {/* 4-Pass tabs */}
      <div className="mt-4 flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Progressive reading passes">
        {([1, 2, 3, 4] as const).map((p) => (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={activePass === p}
            onClick={() => setActivePass(p)}
            className={cn(
              "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activePass === p
                ? "bg-indigo-600 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200",
            )}
          >
            {READING_PASS_META[p].title}
          </button>
        ))}
      </div>

      <div className="mt-3 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
        <strong>Focus ({passMeta.sections}):</strong> {passMeta.tip}
      </div>

      {/* Private Study PDF Upload & Download (Phase 5) */}
      <div className="mt-4 rounded-md border border-slate-200 bg-slate-50/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-800">Private study PDF</div>
          {study.pdfFileName && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <a
                href={`/api/t/${tenantSlug}/reviews/${reviewId}/studies/${study.id}/pdf`}
                download
                className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700 hover:bg-indigo-100"
              >
                Download PDF ({study.pdfFileName})
              </a>
              {canContribute && (canManage || study.pdfUploadedById === currentUserId) && (
                <form action={delPdfAction}>
                  <input type="hidden" name="tenantSlug" value={tenantSlug} />
                  <input type="hidden" name="reviewId" value={reviewId} />
                  <input type="hidden" name="studyId" value={study.id} />
                  <Button type="submit" variant="ghost" disabled={delPdfPending} className="px-2 py-0.5 text-xs text-rose-600 hover:bg-rose-50">
                    Remove PDF
                  </Button>
                </form>
              )}
            </div>
          )}
        </div>
        <FormMessage error={pdfState?.message ?? delPdfState?.message} />
        {canContribute && (!study.pdfFileName || canManage || study.pdfUploadedById === currentUserId) && (
          <form action={pdfAction} className="mt-2 flex flex-wrap items-center gap-2">
            <input type="hidden" name="tenantSlug" value={tenantSlug} />
            <input type="hidden" name="reviewId" value={reviewId} />
            <input type="hidden" name="studyId" value={study.id} />
            <label htmlFor={`study-pdf-file-${study.id}`} className="sr-only">
              Upload PDF for {study.paperCode}
            </label>
            <input
              id={`study-pdf-file-${study.id}`}
              type="file"
              name="file"
              accept="application/pdf"
              required
              className="text-xs text-slate-700 file:mr-2 file:rounded file:border-0 file:bg-slate-200 file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-300"
            />
            <Button type="submit" variant="secondary" disabled={pdfPending} className="px-3 py-1 text-xs">
              {pdfPending ? "Uploading..." : study.pdfFileName ? "Replace PDF" : "Upload PDF"}
            </Button>
          </form>
        )}
      </div>

      {activePass === 3 && (
        <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <strong>Honesty guardrail (§14 &amp; Principle #9):</strong> Do not infer energy consumption from CPU
          utilization. Record exact reported values with units, experimental conditions, and source location (page/table/figure).
        </div>
      )}

      {/* Form 1: Technical extraction values (Sheet 2) */}
      <form
        action={extAction}
        onChange={() => setIsExtractionDirty(true)}
        className="mt-5 space-y-3 rounded-md border border-slate-200 bg-surface p-4"
      >
        <input type="hidden" name="tenantSlug" value={tenantSlug} />
        <input type="hidden" name="reviewId" value={reviewId} />
        <input type="hidden" name="studyId" value={study.id} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Technical data extraction ({showAllFields ? `All ${fields.length} fields` : `Pass ${activePass}`})
            </h3>
            <p className="text-xs text-slate-500">
              Pilot flag (§24) marks early test extractions so ambiguous fields can be refined. Switching pass tabs preserves unsaved entries.
            </p>
          </div>
          {fields.length > 0 && (
            <label className="flex items-center gap-1.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={showAllFields}
                onChange={(e) => setShowAllFields(e.target.checked)}
                className="size-3.5 accent-indigo-600"
              />
              Show all passes
            </label>
          )}
        </div>
        <FormMessage error={extState?.message} />

        {fields.length === 0 ? (
          <p className="rounded bg-slate-50 p-3 text-xs text-slate-600">
            No extraction fields configured yet. Open <strong>Sheet 2: Technical Extraction</strong> to apply a domain
            template or add custom fields.
          </p>
        ) : (
          <fieldset disabled={!canContribute} className="space-y-4">
            {shownFields.length === 0 && (
              <p className="rounded bg-slate-50 p-3 text-xs text-slate-600">
                No extraction fields are assigned to Pass {activePass}. Toggle &ldquo;Show all passes&rdquo; or use the
                reading &amp; gap notes form below.
              </p>
            )}
            {fields.map((field) => {
              const isVisible = showAllFields || field.readingPass === activePass;
              const existing = valueByField.get(field.id);
              const currentStatus = statuses[field.id] ?? existing?.status ?? "empty";
              const selectedMulti = new Set(
                (existing?.value ?? "")
                  .split(";")
                  .map((s) => s.trim())
                  .filter(Boolean),
              );
              const statusId = `ext-status-${field.id}`;
              const valId = `ext-val-${field.id}`;
              const unitId = `ext-unit-${field.id}`;
              const condId = `ext-cond-${field.id}`;
              const srcId = `ext-src-${field.id}`;
              const pilotId = `ext-pilot-${field.id}`;

              return (
                <div
                  key={field.id}
                  className={cn("rounded-md border border-slate-200 bg-slate-50/50 p-3", !isVisible && "hidden")}
                >
                  <input type="hidden" name="fieldIds" value={field.id} />
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium text-slate-900">{field.label}</span>
                      <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        Pass {field.readingPass}
                      </span>
                      {field.isStarter && (
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                          Starter
                        </span>
                      )}
                      {field.isComparisonContext && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                          Context
                        </span>
                      )}
                      {field.rqId && rqCodeById.has(field.rqId) && (
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                          {rqCodeById.get(field.rqId)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <label htmlFor={statusId} className="sr-only">
                        Status for {field.label}
                      </label>
                      <select
                        id={statusId}
                        name={`status__${field.id}`}
                        value={currentStatus}
                        onChange={(e) =>
                          setStatuses((prev) => ({
                            ...prev,
                            [field.id]: e.target.value as ExtractionValueStatus,
                          }))
                        }
                        className="rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                      >
                        {Object.entries(EXTRACTION_VALUE_STATUS_LABELS).map(([val, lbl]) => (
                          <option key={val} value={val}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                      <label htmlFor={pilotId} className="flex items-center gap-1 text-xs text-slate-600">
                        <input
                          id={pilotId}
                          type="checkbox"
                          name={`pilot__${field.id}`}
                          value="1"
                          defaultChecked={existing?.isPilot ?? false}
                          className="size-3.5 accent-indigo-600"
                        />
                        Pilot
                      </label>
                    </div>
                  </div>

                  {currentStatus === "extracted" && (
                    <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                      <div className={field.fieldType === "number_unit" ? "sm:col-span-1" : "sm:col-span-2"}>
                        <label htmlFor={valId} className="block text-[11px] font-medium text-slate-600">
                          Reported value
                        </label>
                        {field.fieldType === "select" ? (
                          <select
                            id={valId}
                            name={`value__${field.id}`}
                            defaultValue={existing?.value ?? ""}
                            className="mt-0.5 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                          >
                            <option value="">Select...</option>
                            {field.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : field.fieldType === "boolean" ? (
                          <select
                            id={valId}
                            name={`value__${field.id}`}
                            defaultValue={existing?.value ?? ""}
                            className="mt-0.5 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                          >
                            <option value="">Select...</option>
                            <option value="Yes">Yes</option>
                            <option value="No">No</option>
                          </select>
                        ) : field.fieldType === "multi_select" ? (
                          <div className="mt-1 flex flex-wrap gap-2">
                            {field.options.map((opt, idx) => (
                              <label key={opt} className="flex items-center gap-1 text-xs text-slate-700">
                                <input
                                  id={`${valId}-${idx}`}
                                  type="checkbox"
                                  name={`value__${field.id}`}
                                  value={opt}
                                  defaultChecked={selectedMulti.has(opt)}
                                  className="size-3.5 accent-indigo-600"
                                />
                                {opt}
                              </label>
                            ))}
                          </div>
                        ) : (
                          <input
                            id={valId}
                            type="text"
                            name={`value__${field.id}`}
                            defaultValue={existing?.value ?? ""}
                            placeholder={field.fieldType === "number_unit" ? "e.g. 0.15" : "Exact reported value"}
                            className="mt-0.5 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        )}
                      </div>

                      {field.fieldType === "number_unit" && (
                        <div>
                          <label htmlFor={unitId} className="block text-[11px] font-medium text-slate-600">
                            Unit
                          </label>
                          <input
                            id={unitId}
                            type="text"
                            name={`unit__${field.id}`}
                            defaultValue={existing?.unit ?? ""}
                            placeholder="e.g. m RMSE, ms, W"
                            className="mt-0.5 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </div>
                      )}

                      <div>
                        <label htmlFor={condId} className="block text-[11px] font-medium text-slate-600">
                          Experimental condition
                        </label>
                        <input
                          id={condId}
                          type="text"
                          name={`condition__${field.id}`}
                          defaultValue={existing?.conditionNote ?? ""}
                          placeholder="Dataset / hardware / setting"
                          className="mt-0.5 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                        />
                      </div>

                      <div>
                        <label htmlFor={srcId} className="block text-[11px] font-medium text-slate-600">
                          Source location
                        </label>
                        <input
                          id={srcId}
                          type="text"
                          name={`source__${field.id}`}
                          defaultValue={existing?.sourceLocation ?? ""}
                          placeholder="e.g. Table II, p. 1012"
                          className="mt-0.5 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                        />
                      </div>
                    </div>
                  )}

                  {(currentStatus === "nr" || currentStatus === "na") && (
                    <div className="max-w-sm">
                      <label htmlFor={srcId} className="block text-[11px] font-medium text-slate-600">
                        Verification note / section checked (optional)
                      </label>
                      <input
                        id={srcId}
                        type="text"
                        name={`source__${field.id}`}
                        defaultValue={existing?.sourceLocation ?? ""}
                        placeholder={
                          currentStatus === "nr"
                            ? "e.g. Checked §V & Table III — not reported"
                            : "e.g. Simulation only — not applicable"
                        }
                        className="mt-0.5 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                  )}
                </div>
              );
            })}
            {canContribute && (
              <div className="flex items-center justify-end gap-3">
                {isExtractionDirty && (
                  <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                    Unsaved changes
                  </span>
                )}
                <Button type="submit" disabled={extPending}>
                  {extPending ? "Saving..." : "Save extraction values"}
                </Button>
              </div>
            )}
          </fieldset>
        )}
      </form>

      {/* Form 2: Reading progress, provenance & Sheet 3 gap notes */}
      <form action={metaAction} className="mt-5 space-y-4 rounded-md border border-slate-200 bg-surface p-4">
        <input type="hidden" name="tenantSlug" value={tenantSlug} />
        <input type="hidden" name="reviewId" value={reviewId} />
        <input type="hidden" name="studyId" value={study.id} />
        <h3 className="text-sm font-semibold text-slate-900">
          Reading progress, citation provenance &amp; Sheet 3 gap notes
        </h3>
        <FormMessage error={metaState?.message} />
        <fieldset disabled={!canContribute} className="space-y-4">

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="study-meta-reading-status" className="block text-xs font-medium text-slate-700">
              Reading status (§13)
            </label>
            <select
              id="study-meta-reading-status"
              name="readingStatus"
              defaultValue={study.readingStatus}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
            >
              {Object.entries(READING_STATUS_LABELS).map(([val, lbl]) => (
                <option key={val} value={val}>
                  {lbl}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="study-meta-pass" className="block text-xs font-medium text-slate-700">
              Passes completed (0–4)
            </label>
            <select
              id="study-meta-pass"
              name="passCompleted"
              defaultValue={String(study.passCompleted)}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
            >
              <option value="0">0 / 4 — Not started</option>
              <option value="1">1 / 4 — Abstract &amp; Intro</option>
              <option value="2">2 / 4 — Methodology</option>
              <option value="3">3 / 4 — Results &amp; Discussion</option>
              <option value="4">4 / 4 — Critical Analysis complete</option>
            </select>
          </div>
          <div>
            <label htmlFor="study-meta-discovery" className="block text-xs font-medium text-slate-700">
              Discovery method
            </label>
            <select
              id="study-meta-discovery"
              name="discoveryMethod"
              defaultValue={study.discoveryMethod}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
            >
              {Object.entries(DISCOVERY_METHOD_LABELS).map(([val, lbl]) => (
                <option key={val} value={val}>
                  {lbl}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="study-meta-seeded" className="block text-xs font-medium text-slate-700">
              Seeded from paper (§7 Step 4)
            </label>
            <select
              id="study-meta-seeded"
              name="seededFromStudyId"
              defaultValue={study.seededFromStudyId ?? ""}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
            >
              <option value="">None (direct search)</option>
              {otherStudies.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.paperCode} — {o.title.slice(0, 40)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="study-meta-relevance" className="block text-xs font-medium text-slate-700">
              Relevance to review
            </label>
            <select
              id="study-meta-relevance"
              name="relevance"
              defaultValue={study.relevance ?? ""}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
            >
              <option value="">Unrated</option>
              {Object.entries(RELEVANCE_LABELS).map(([val, lbl]) => (
                <option key={val} value={val}>
                  {lbl}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="study-meta-relevance-reason" className="block text-xs font-medium text-slate-700">
              Relevance reason
            </label>
            <input
              id="study-meta-relevance-reason"
              type="text"
              name="relevanceReason"
              defaultValue={study.relevanceReason ?? ""}
              placeholder="Why is this paper High / Medium / Low relevance?"
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
            />
          </div>
        </div>

        {researchQuestions.length > 0 && (
          <fieldset>
            <legend className="text-xs font-medium text-slate-700">Relevant research questions (§10)</legend>
            <div className="mt-1.5 flex flex-wrap gap-3">
              {researchQuestions.map((rq) => (
                <label key={rq.id} className="flex items-center gap-1.5 text-xs text-slate-700">
                  <input
                    id={`study-meta-rq-${rq.id}`}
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

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="study-meta-limitations" className="block text-xs font-medium text-slate-700">
              Authors&apos; limitations (Pass 3)
            </label>
            <textarea
              id="study-meta-limitations"
              name="authorsLimitations"
              rows={2}
              defaultValue={study.authorsLimitations ?? ""}
              placeholder="Weaknesses explicitly acknowledged by the authors"
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
          <div>
            <label htmlFor="study-meta-future-work" className="block text-xs font-medium text-slate-700">
              Future work (Pass 4)
            </label>
            <textarea
              id="study-meta-future-work"
              name="futureWork"
              rows={2}
              defaultValue={study.futureWork ?? ""}
              placeholder="Open questions suggested by the authors"
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
          <div>
            <label htmlFor="study-meta-critical" className="block text-xs font-medium text-slate-700">
              Your critical observation (Pass 4)
            </label>
            <textarea
              id="study-meta-critical"
              name="criticalObservation"
              rows={2}
              defaultValue={study.criticalObservation ?? ""}
              placeholder="Independent evidence-based assessment"
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
          <div>
            <label htmlFor="study-meta-debate" className="block text-xs font-medium text-slate-700">
              Evidence of debate (Pass 4)
            </label>
            <textarea
              id="study-meta-debate"
              name="debateEvidence"
              rows={2}
              defaultValue={study.debateEvidence ?? ""}
              placeholder="Competing findings, methods, or trade-offs"
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
          <div>
            <label htmlFor="study-meta-potential-gap" className="block text-xs font-medium text-slate-700">
              Potential research gap (Pass 4)
            </label>
            <textarea
              id="study-meta-potential-gap"
              name="potentialGap"
              rows={2}
              defaultValue={study.potentialGap ?? ""}
              placeholder="Candidate unanswered question (verify across ≥2 papers on Landscape & Gaps)"
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
          <div>
            <label htmlFor="study-meta-supporting" className="block text-xs font-medium text-slate-700">
              Supporting / challenging papers note
            </label>
            <textarea
              id="study-meta-supporting"
              name="supportingPapersNote"
              rows={2}
              defaultValue={study.supportingPapersNote ?? ""}
              placeholder="Other paper IDs supporting or challenging this observation"
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
        </div>

        {canContribute && (
          <div className="flex justify-end">
            <Button type="submit" disabled={metaPending}>
              {metaPending ? "Saving..." : "Save reading & gap notes"}
            </Button>
          </div>
        )}
        </fieldset>
      </form>
    </Card>
  );
}
