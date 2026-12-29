"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { DECISION_LABEL, type Decision, type SubmissionStatus } from "@/lib/pipeline";
import { SubmissionStatusBadge } from "@/components/ui";
import { useWorkspace } from "./workspace";

export function NextStep({
  priority,
  guided,
  done,
  total,
  assigned,
  conflicts,
  draftImportBatches = 0,
  openEscalations = 0,
  missingFullText = 0,
  unresolvedImpactCount = 0,
  pendingVerificationCount = 0,
  evidencePackagesCount = 0,
  linkedSubmission = null,
}: {
  priority: string[] | null;
  guided: string[];
  done: number;
  total: number;
  assigned: number;
  conflicts: number;
  draftImportBatches?: number;
  openEscalations?: number;
  missingFullText?: number;
  unresolvedImpactCount?: number;
  pendingVerificationCount?: number;
  evidencePackagesCount?: number;
  linkedSubmission?: {
    id: string;
    title: string;
    status: SubmissionStatus;
    latestDecision: { round: number; decision: Decision } | null;
  } | null;
}) {
  const { root, resume, store, prefs } = useWorkspace();
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const drafts = [...store.saved.entries()].filter(([key]) => store.pending.get(key) !== null);
  const [expanded, setExpanded] = useState("");
  const [label, path] = priority ?? (drafts.length ? ["Review private drafts", "#drafts"] : guided);
  return (
    <div className="grid gap-4 md:grid-cols-[3fr_2fr]">
      <section className="rounded-xl border border-indigo-200 bg-surface p-5 shadow-xs">
        <p className="text-xs font-semibold tracking-wide text-indigo-700 uppercase">Recommended next</p>
        <h2 className="mt-2 text-xl font-semibold">{label}</h2>
        {prefs.mode === "Beginner" && (
          <p className="mt-2 text-sm text-slate-600">
            Your team’s phase and your personal queue can differ. You can open any section from the sidebar.
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-4 text-sm font-medium">
          <Link href={root + path} className="rounded-lg bg-indigo-600 px-4 py-2.5 text-white">
            Continue →
          </Link>
          {resume && (
            <Link className="text-indigo-700" href={root + resume}>
              Resume {resume.slice(1).split("?")[0]}
            </Link>
          )}
        </div>
        {drafts.length > 0 && (
          <div id="drafts" className="mt-4 space-y-2 text-sm">
            {drafts.map(([key, draft]) => (
              <details
                key={key}
                open={expanded === key}
                onToggle={(event) => {
                  if (event.currentTarget.open) setExpanded(key);
                  else setExpanded((current) => (current === key ? "" : current));
                }}
              >
                <summary className="cursor-pointer">Private draft · {key.split(":")[0]}</summary>
                {expanded === key && (
                  <pre className="my-2 whitespace-pre-wrap">
                    {Object.entries(draft.edits)
                      .map(([name, values]) => name + " · " + values.join(", "))
                      .join("\n")}
                  </pre>
                )}
                <Link className="text-indigo-700" href={root + draft.path + "#draft-" + key}>
                  Open form
                </Link>
                <button
                  type="button"
                  className="ml-4 py-2 text-slate-600 underline"
                  onClick={() => {
                    if (window.confirm("Permanently discard this private draft?")) {
                      store.stage(key, null);
                      void store.flush(key);
                    }
                  }}
                >
                  Discard
                </button>
              </details>
            ))}
          </div>
        )}
      </section>
      <section className="rounded-xl border border-slate-200 bg-surface p-5 text-sm shadow-xs">
        <h2 className="font-semibold">Formal screening</h2>
        <p className="mt-3 text-slate-600">
          {done} of {total} decided or marked unavailable
        </p>
        <div className="my-3 h-1.5 rounded-full bg-slate-100">
          <div className="h-full rounded-full bg-indigo-600" style={{ width: (100 * done) / (total || 1) + "%" }} />
        </div>
        <p>Assigned to you · {assigned} awaiting a vote</p>
        <p>
          {conflicts > 0 ? (
            <Link className="text-indigo-700 underline" href={root + "/screening?view=conflicts"}>
              {conflicts} unresolved conflict{conflicts === 1 ? "" : "s"}
            </Link>
          ) : (
            <>{conflicts} unresolved conflicts</>
          )}
        </p>
        {openEscalations > 0 && (
          <p className="mt-1">
            <Link className="text-indigo-700 underline" href={root + "/screening?view=conflicts"}>
              {openEscalations} open protocol / retrieval escalation{openEscalations === 1 ? "" : "s"} →
            </Link>
          </p>
        )}
        {draftImportBatches > 0 && (
          <p className="mt-1">
            <Link className="text-indigo-700 underline" href={root + "/searches?section=imports"}>
              {draftImportBatches} draft import batch{draftImportBatches === 1 ? "" : "es"} awaiting release →
            </Link>
          </p>
        )}
        {missingFullText > 0 && (
          <p className="mt-1">
            <Link className="text-indigo-700 underline" href={root + "/screening?view=ft&pdf=no_pdf"}>
              {missingFullText} full-text paper{missingFullText === 1 ? "" : "s"} missing PDF →
            </Link>
          </p>
        )}
        {pendingVerificationCount > 0 && (
          <p className="mt-1">
            <Link className="text-indigo-700 underline" href={root + "/studies?sheet=extraction&pool=included"}>
              {pendingVerificationCount} extracted value{pendingVerificationCount === 1 ? "" : "s"} awaiting verification →
            </Link>
          </p>
        )}
        {unresolvedImpactCount > 0 && (
          <p className="mt-1">
            <Link className="font-medium text-amber-800 underline" href={root + "/synthesis?view=answers#impact-review"}>
              {unresolvedImpactCount} finding{unresolvedImpactCount === 1 ? "" : "s"} / answer
              {unresolvedImpactCount === 1 ? "" : "s"} need impact review →
            </Link>
          </p>
        )}
        {evidencePackagesCount > 0 && (
          <p className="mt-1">
            <Link className="text-indigo-700 underline" href={root + "/reporting"}>
              {evidencePackagesCount} archived evidence package{evidencePackagesCount === 1 ? "" : "s"} →
            </Link>
          </p>
        )}
        {linkedSubmission && (
          <div className="mt-3 border-t border-slate-100 pt-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-800">Submission:</span>
              <SubmissionStatusBadge status={linkedSubmission.status} />
            </div>
            {linkedSubmission.latestDecision && (
              <p className="mt-0.5 text-xs text-slate-600">
                Round {linkedSubmission.latestDecision.round}: {DECISION_LABEL[linkedSubmission.latestDecision.decision]}
              </p>
            )}
            <Link
              className="mt-1 inline-block text-xs text-indigo-700 underline"
              href={root.replace(/\/reviews\/[^/]+$/, "") + "/submissions/" + linkedSubmission.id}
            >
              Open linked submission →
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}
