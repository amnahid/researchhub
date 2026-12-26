"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import { useResultToast, useToast } from "@/components/toast";
import { Button, Card, Field, FormMessage, SelectField, TextAreaField } from "@/components/ui";
import {
  DATABASE_PRESETS,
  DISCOVERY_METHOD_LABELS,
  buildBooleanQuery,
  externalSearchLinks,
} from "@/lib/prisma";
import {
  addReviewSearch,
  addStudyFromLibrary,
  commitReviewImport,
  discoverOpenAlexCitations,
  importOpenAlexCitations,
  previewReviewImport,
  type OpenAlexPreviewState,
  type ReviewImportPreview,
} from "./actions";

type ConceptRow = { concept: string; synonyms: string };

export function BooleanQueryBuilder({
  onUseQuery,
}: {
  onUseQuery?: (query: string, conceptsJson: string) => void;
}) {
  const toast = useToast();
  const [rows, setRows] = useState<ConceptRow[]>([
    { concept: "Population", synonyms: "UAV, drone, unmanned aerial vehicle" },
    { concept: "Method", synonyms: "visual-inertial odometry, visual-inertial SLAM" },
  ]);

  const parsedConcepts = useMemo(
    () =>
      rows
        .map((r) => ({
          concept: r.concept.trim(),
          synonyms: r.synonyms
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        }))
        .filter((c) => c.concept || c.synonyms.length > 0),
    [rows],
  );
  const query = useMemo(() => buildBooleanQuery(parsedConcepts), [parsedConcepts]);
  const hasNot = /\bNOT\b/.test(query);
  const links = useMemo(() => externalSearchLinks(query), [query]);

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900">Concept &amp; Boolean query builder (§20)</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Combine concepts with <code>AND</code> and synonyms with <code>OR</code>. Adapt syntax to each database.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          className="px-2.5 py-1 text-xs"
          onClick={() => setRows((prev) => [...prev, { concept: "", synonyms: "" }])}
        >
          + Add concept
        </Button>
      </div>

      <div className="mt-4 space-y-2">
        {rows.map((row, idx) => (
          <div key={idx} className="grid gap-2 sm:grid-cols-12">
            <input
              type="text"
              aria-label={`Concept ${idx + 1} name`}
              placeholder="Concept"
              value={row.concept}
              onChange={(e) =>
                setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, concept: e.target.value } : r)))
              }
              className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900 sm:col-span-3"
            />
            <input
              type="text"
              aria-label={`Concept ${idx + 1} synonyms`}
              placeholder="Comma-separated synonyms"
              value={row.synonyms}
              onChange={(e) =>
                setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, synonyms: e.target.value } : r)))
              }
              className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900 sm:col-span-8"
            />
            {rows.length > 1 && (
              <Button
                type="button"
                variant="ghost"
                className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50 sm:col-span-1"
                onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
              >
                Remove
              </Button>
            )}
          </div>
        ))}
      </div>

      <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-3">
        <pre className="whitespace-pre-wrap font-mono text-xs text-slate-800">{query || "(add synonyms above)"}</pre>
      </div>

      {hasNot && (
        <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
          Caution (§20): using <code>NOT</code> may accidentally exclude relevant studies. Verify against known papers.
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          className="px-3 py-1.5 text-xs"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(query);
              toast.success("Boolean query copied");
            } catch {
              toast.error("Could not copy query");
            }
          }}
        >
          Copy query
        </Button>
        {onUseQuery && (
          <Button
            type="button"
            variant="secondary"
            className="px-3 py-1.5 text-xs"
            onClick={() => onUseQuery(query, JSON.stringify(parsedConcepts))}
          >
            Copy into search log form
          </Button>
        )}
        <span className="ml-auto flex flex-wrap gap-2 text-xs">
          {links.map((l) => (
            <a
              key={l.name}
              href={l.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="rounded-full border border-slate-200 bg-surface px-2.5 py-1 font-medium text-indigo-600 hover:bg-indigo-50"
            >
              {l.name} ↗
            </a>
          ))}
        </span>
      </div>
    </Card>
  );
}

export function SearchLogSection({
  tenantSlug,
  reviewId,
  today,
}: {
  tenantSlug: string;
  reviewId: string;
  today: string;
}) {
  const [queryText, setQueryText] = useState("");
  const [conceptsJson, setConceptsJson] = useState("");
  const [state, formAction, pending] = useActionState(addReviewSearch, undefined);
  useResultToast(state, { inlineErrors: true });

  return (
    <div className="space-y-6">
      <BooleanQueryBuilder
        onUseQuery={(q, json) => {
          setQueryText(q);
          setConceptsJson(json);
        }}
      />

      <Card>
        <h2 className="font-semibold text-slate-900">Log a database search (§20–21)</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Record the exact search string, database, date, filters, and retrieved count for reproducibility.
        </p>

        <form action={formAction} key={state?.success} className="mt-4 space-y-4">
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="reviewId" value={reviewId} />
          <input type="hidden" name="conceptsJson" value={conceptsJson} />
          <FormMessage error={state?.message} />

          <div className="grid gap-4 sm:grid-cols-3">
            <SelectField
              id="search-phase"
              label="Search phase"
              name="phase"
              options={[
                { value: "formal", label: "Formal (counts in PRISMA)" },
                { value: "exploratory", label: "Exploratory (scoping)" },
              ]}
              defaultValue={state?.values?.phase ?? "formal"}
              errors={state?.errors?.phase}
            />
            <div>
              <label htmlFor="search-db" className="block text-sm font-medium text-slate-700">
                Database
              </label>
              <input
                id="search-db"
                name="databaseName"
                list="db-presets"
                required
                placeholder="e.g. IEEE Xplore"
                defaultValue={state?.values?.databaseName ?? ""}
                className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs"
              />
              <datalist id="db-presets">
                {DATABASE_PRESETS.map((dbName) => (
                  <option key={dbName} value={dbName} />
                ))}
              </datalist>
              {state?.errors?.databaseName?.[0] && (
                <p className="mt-1 text-sm text-rose-600">{state.errors.databaseName[0]}</p>
              )}
            </div>
            <Field
              id="search-date"
              label="Date searched"
              name="searchedAt"
              type="date"
              defaultValue={state?.values?.searchedAt ?? today}
              errors={state?.errors?.searchedAt}
            />
          </div>

          <TextAreaField
            id="search-query"
            label="Exact search string"
            name="queryString"
            required
            rows={3}
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder='("UAV" OR "drone") AND ("visual-inertial odometry" OR VIO)'
            errors={state?.errors?.queryString}
          />

          <div className="grid gap-4 sm:grid-cols-3">
            <Field
              id="search-retrieved"
              label="Records retrieved"
              name="recordsRetrieved"
              type="number"
              min={0}
              defaultValue={state?.values?.recordsRetrieved ?? "0"}
              errors={state?.errors?.recordsRetrieved}
            />
            <Field
              id="search-dups"
              label="Duplicates removed"
              name="duplicatesRemoved"
              type="number"
              min={0}
              defaultValue={state?.values?.duplicatesRemoved ?? "0"}
              errors={state?.errors?.duplicatesRemoved}
            />
            <Field
              id="search-filters"
              label="Filters & limits"
              name="filtersNote"
              placeholder="e.g. 2018–2026, English, journals & conf."
              defaultValue={state?.values?.filtersNote ?? ""}
              errors={state?.errors?.filtersNote}
            />
          </div>

          <Field
            id="search-pilot"
            label="Pilot check note (optional)"
            name="pilotCheckNote"
            placeholder="Did the query retrieve known foundational papers?"
            defaultValue={state?.values?.pilotCheckNote ?? ""}
            errors={state?.errors?.pilotCheckNote}
          />

          <Button type="submit" disabled={pending}>
            {pending ? "Logging search..." : "Log search"}
          </Button>
        </form>
      </Card>
    </div>
  );
}

export function BatchImportCard({
  tenantSlug,
  reviewId,
  searches,
}: {
  tenantSlug: string;
  reviewId: string;
  searches: { id: string; databaseName: string; phase: string }[];
}) {
  const toast = useToast();
  const [format, setFormat] = useState<"ris" | "bibtex" | "csv">("ris");
  const [text, setText] = useState("");
  const [pool, setPool] = useState<"formal" | "exploratory">("formal");
  const [sourceSearchId, setSourceSearchId] = useState("");
  const [discoveryMethod, setDiscoveryMethod] = useState("database");
  const [isReview, setIsReview] = useState(false);
  const [isFoundational, setIsFoundational] = useState(false);
  const [isPrimary, setIsPrimary] = useState(true);
  const [preview, setPreview] = useState<ReviewImportPreview | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.name.toLowerCase().endsWith(".bib")) setFormat("bibtex");
    else if (file.name.toLowerCase().endsWith(".ris")) setFormat("ris");
    else if (file.name.toLowerCase().endsWith(".csv")) setFormat("csv");
    setText(await file.text());
    setPreview(null);
  };

  return (
    <Card>
      <h2 className="font-semibold text-slate-900">Batch import &amp; deduplicate (.bib, .ris, .csv)</h2>
      <p className="mt-0.5 text-xs text-slate-500">
        Duplicates are detected against this review&apos;s existing studies by normalized DOI and title + year.
        New entries are also saved to the group&apos;s reference library.
      </p>

      <div className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-4">
          <SelectField
            id="import-format"
            label="Format"
            name="format"
            value={format}
            onChange={(e) => {
              setFormat(e.target.value as "ris" | "bibtex" | "csv");
              setPreview(null);
            }}
            options={[
              { value: "ris", label: "RIS (.ris)" },
              { value: "bibtex", label: "BibTeX (.bib)" },
              { value: "csv", label: "CSV (.csv)" },
            ]}
          />
          <SelectField
            id="import-pool"
            label="Target pool"
            name="pool"
            value={pool}
            onChange={(e) => setPool(e.target.value as "formal" | "exploratory")}
            options={[
              { value: "formal", label: "Formal (screening queue)" },
              { value: "exploratory", label: "Exploratory (reading only)" },
            ]}
          />
          <SelectField
            id="import-method"
            label="Discovery method"
            name="discoveryMethod"
            value={discoveryMethod}
            onChange={(e) => setDiscoveryMethod(e.target.value)}
            options={Object.entries(DISCOVERY_METHOD_LABELS).map(([value, label]) => ({ value, label }))}
          />
          <SelectField
            id="import-search"
            label="Link to search log"
            name="sourceSearchId"
            placeholder="None"
            value={sourceSearchId}
            onChange={(e) => setSourceSearchId(e.target.value)}
            options={searches.map((s) => ({
              value: s.id,
              label: `${s.databaseName} (${s.phase})`,
            }))}
          />
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
          <span className="font-medium">Default categories (overlapping):</span>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} className="size-4 accent-indigo-600" />
            Primary
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={isReview} onChange={(e) => setIsReview(e.target.checked)} className="size-4 accent-indigo-600" />
            Review
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={isFoundational} onChange={(e) => setIsFoundational(e.target.checked)} className="size-4 accent-indigo-600" />
            Foundational
          </label>
        </div>

        <div>
          <label htmlFor="import-file" className="block text-sm font-medium text-slate-700">
            Upload file (optional, max 2 MB)
          </label>
          <input
            id="import-file"
            type="file"
            accept=".bib,.ris,.csv,.txt"
            onChange={handleFile}
            className="mt-1 block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-surface file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-slate-700"
          />
        </div>

        <TextAreaField
          id="import-text"
          label="Records to import"
          name="importText"
          rows={6}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setPreview(null);
          }}
          placeholder="Paste .ris, .bib, or .csv export content here..."
        />

        {preview?.error && <FormMessage error={preview.error} />}
        {preview?.success && <FormMessage success={preview.success} />}

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={isPending || !text.trim()}
            onClick={() =>
              startTransition(async () => {
                const res = await previewReviewImport(tenantSlug, reviewId, format, text);
                setPreview(res);
                if (res.error) toast.error(res.error);
              })
            }
          >
            {isPending ? "Checking..." : "Preview & check duplicates"}
          </Button>
          {preview?.entries && (preview.freshCount ?? 0) > 0 && (
            <Button
              type="button"
              disabled={isPending}
              onClick={() =>
                startTransition(async () => {
                  const res = await commitReviewImport({
                    tenantSlug,
                    reviewId,
                    format,
                    text,
                    pool,
                    sourceSearchId: sourceSearchId || undefined,
                    discoveryMethod,
                    isReview,
                    isFoundational,
                    isPrimary,
                  });
                  setPreview(res);
                  if (res.error) toast.error(res.error);
                  else {
                    toast.success(res.success ?? "Import complete");
                    setText("");
                  }
                })
              }
            >
              {isPending ? "Importing..." : `Import ${preview.freshCount} new stud${preview.freshCount === 1 ? "y" : "ies"}`}
            </Button>
          )}
        </div>

        {preview?.entries && (
          <div className="rounded-md border border-slate-200 p-3">
            <p className="mb-2 text-xs font-medium text-slate-700">
              Preview: {preview.freshCount} new · {preview.duplicateCount} duplicate{preview.duplicateCount === 1 ? "" : "s"} skipped
            </p>
            <ul className="max-h-60 divide-y divide-slate-100 overflow-y-auto text-xs">
              {preview.entries.map((e, i) => (
                <li key={`${e.citationKey}-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <span className={e.duplicateReason ? "text-slate-400 line-through" : "text-slate-800"}>
                    {e.title} {e.year ? `(${e.year})` : ""}
                  </span>
                  {e.duplicateReason ? (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800">
                      {e.duplicateReason}
                    </span>
                  ) : (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800">New</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}

export function AddFromLibraryForm({
  tenantSlug,
  reviewId,
  availableRefs,
}: {
  tenantSlug: string;
  reviewId: string;
  availableRefs: { id: string; citationKey: string; title: string; year: number | null }[];
}) {
  const [state, formAction, pending] = useActionState(addStudyFromLibrary, undefined);
  useResultToast(state, { inlineErrors: true });

  if (availableRefs.length === 0) {
    return (
      <p className="text-xs text-slate-500">
        All references from this group&apos;s library are already linked to this review.
      </p>
    );
  }

  return (
    <form action={formAction} key={state?.success} className="space-y-3">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <FormMessage error={state?.message} />
      <div className="grid gap-3 md:grid-cols-3">
        <SelectField
          id="lib-ref-select"
          label="Reference from group library"
          name="referenceId"
          required
          options={availableRefs.map((r) => ({
            value: r.id,
            label: `${r.citationKey}: ${r.title.slice(0, 65)}${r.year ? ` (${r.year})` : ""}`,
          }))}
        />
        <SelectField
          id="lib-pool-select"
          label="Pool"
          name="pool"
          defaultValue="formal"
          options={[
            { value: "formal", label: "Formal" },
            { value: "exploratory", label: "Exploratory" },
          ]}
        />
        <SelectField
          id="lib-method-select"
          label="Discovery method"
          name="discoveryMethod"
          defaultValue="manual"
          options={Object.entries(DISCOVERY_METHOD_LABELS).map(([value, label]) => ({ value, label }))}
        />
      </div>
      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" name="isPrimary" defaultChecked className="size-4 accent-indigo-600" />
          Primary
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" name="isReview" className="size-4 accent-indigo-600" />
          Review
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" name="isFoundational" className="size-4 accent-indigo-600" />
          Foundational
        </label>
        <Button type="submit" variant="secondary" disabled={pending} className="ml-auto px-3 py-1.5 text-xs">
          {pending ? "Adding..." : "Add to review"}
        </Button>
      </div>
    </form>
  );
}

// ---------------- OPENALEX CITATION SNOWBALLING (Phase 5) ----------------

export function OpenAlexDiscoveryPanel({
  tenantSlug,
  reviewId,
  seedStudies,
}: {
  tenantSlug: string;
  reviewId: string;
  seedStudies: { id: string; paperCode: string; title: string; doi: string }[];
}) {
  const toast = useToast();
  const [selectedSeedId, setSelectedSeedId] = useState("");
  const [manualDoi, setManualDoi] = useState("");
  const [direction, setDirection] = useState<"backward" | "forward">("backward");
  const [selectedIndexes, setSelectedIndexes] = useState<number[]>([]);
  const [importPool, setImportPool] = useState<"formal" | "exploratory">("formal");

  const [previewState, discoverAction, discovering] = useActionState(
    async (prev: OpenAlexPreviewState, fd: FormData) => {
      const res = await discoverOpenAlexCitations(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) {
        toast.success(res.success);
        const fresh = (res.items ?? [])
          .map((item, idx) => (item.duplicateReason ? -1 : idx))
          .filter((idx) => idx >= 0);
        setSelectedIndexes(fresh);
      }
      return res;
    },
    undefined,
  );

  const [importState, importAction, importing] = useActionState(
    async (prev: { message?: string; success?: string } | undefined, fd: FormData) => {
      const res = await importOpenAlexCitations(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) {
        toast.success(res.success);
        setSelectedIndexes([]);
      }
      return res;
    },
    undefined,
  );

  const items = previewState?.items ?? [];
  const toggleIndex = (idx: number) => {
    setSelectedIndexes((cur) => (cur.includes(idx) ? cur.filter((x) => x !== idx) : [...cur, idx]));
  };

  return (
    <Card>
      <div className="mb-3">
        <h2 className="font-semibold text-slate-900">Citation snowballing via OpenAlex (§7 Step 4)</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Discover backward references (papers cited by a seed study) or forward citations (newer papers citing it),
          with automatic deduplication against this review. No API key required.
        </p>
      </div>

      <form action={discoverAction} className="space-y-3">
        <input type="hidden" name="tenantSlug" value={tenantSlug} />
        <input type="hidden" name="reviewId" value={reviewId} />
        <div className="grid gap-3 md:grid-cols-3">
          <SelectField
            id="oa-seed-study"
            label="Seed study (from this review)"
            name="seedStudyId"
            placeholder="Or enter a DOI manually →"
            value={selectedSeedId}
            onChange={(e) => {
              setSelectedSeedId(e.target.value);
              const found = seedStudies.find((s) => s.id === e.target.value);
              if (found) setManualDoi(found.doi);
            }}
            options={seedStudies.map((s) => ({
              value: s.id,
              label: `${s.paperCode}: ${s.title.slice(0, 50)}`,
            }))}
          />
          <Field
            id="oa-doi"
            label="DOI"
            name="doi"
            value={manualDoi}
            onChange={(e) => {
              setManualDoi(e.target.value);
              if (selectedSeedId) setSelectedSeedId("");
            }}
            placeholder="10.1109/TRO.2018.2853729"
          />
          <SelectField
            id="oa-direction"
            label="Snowball direction"
            name="direction"
            value={direction}
            onChange={(e) => setDirection(e.target.value === "forward" ? "forward" : "backward")}
            options={[
              { value: "backward", label: "Backward (references cited by seed)" },
              { value: "forward", label: "Forward (papers citing seed)" },
            ]}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" disabled={discovering || (!selectedSeedId && !manualDoi.trim())}>
            {discovering ? "Searching OpenAlex..." : "Discover via OpenAlex"}
          </Button>
          {previewState?.message && <FormMessage error={previewState.message} />}
          {previewState?.success && <FormMessage success={previewState.success} />}
        </div>
      </form>

      {items.length > 0 && (
        <form action={importAction} className="mt-4 space-y-3 rounded-md border border-slate-200 p-3">
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="reviewId" value={reviewId} />
          <input type="hidden" name="direction" value={previewState?.direction ?? direction} />
          <input type="hidden" name="seedStudyId" value={previewState?.seedStudyId ?? ""} />
          <input type="hidden" name="recordsJson" value={JSON.stringify(items)} />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
            <span className="font-medium">
              Results for <code>{previewState?.seedDoi}</code> ({previewState?.direction} citations)
            </span>
            <div className="flex items-center gap-2">
              <label htmlFor="oa-import-pool" className="font-medium text-slate-600">
                Target pool:
              </label>
              <select
                id="oa-import-pool"
                name="pool"
                value={importPool}
                onChange={(e) => setImportPool(e.target.value === "exploratory" ? "exploratory" : "formal")}
                className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-800"
              >
                <option value="formal">Formal</option>
                <option value="exploratory">Exploratory</option>
              </select>
            </div>
          </div>

          <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto text-xs" aria-label="OpenAlex citation results">
            {items.map((item, idx) => {
              const isDup = Boolean(item.duplicateReason);
              const checked = !isDup && selectedIndexes.includes(idx);
              return (
                <li key={`${item.doi ?? item.title}-${idx}`} className="flex items-start gap-2.5 py-2">
                  <input
                    id={`oa-item-${idx}`}
                    type="checkbox"
                    name="selectedIndexes"
                    value={String(idx)}
                    checked={checked}
                    disabled={isDup}
                    onChange={() => toggleIndex(idx)}
                    className="mt-0.5 size-4 accent-indigo-600 disabled:opacity-40"
                  />
                  <label htmlFor={`oa-item-${idx}`} className="min-w-0 flex-1">
                    <span className={isDup ? "text-slate-400 line-through" : "font-medium text-slate-800"}>
                      {item.title}
                      {item.year ? ` (${item.year})` : ""}
                    </span>
                    <div className="mt-0.5 text-slate-500">
                      {[item.authors, item.venue, item.doi ? `doi:${item.doi}` : null].filter(Boolean).join(" · ")}
                    </div>
                  </label>
                  {isDup ? (
                    <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800">
                      {item.duplicateReason}
                    </span>
                  ) : (
                    <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800">
                      New
                    </span>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={importing || selectedIndexes.length === 0}>
              {importing ? "Importing..." : `Import selected (${selectedIndexes.length})`}
            </Button>
            {importState?.message && <FormMessage error={importState.message} />}
            {importState?.success && <FormMessage success={importState.success} />}
          </div>
        </form>
      )}
    </Card>
  );
}
