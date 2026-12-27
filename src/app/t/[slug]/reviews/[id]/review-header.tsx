import Link from "next/link";
import { REVIEW_PHASES, type LiteratureReview } from "@/db/schema";
import { REVIEW_PHASE_META, resolveReviewFeatures } from "@/lib/review-templates";
import { LiveRefresh } from "@/components/live";
import { ReviewPhaseBadge, cn, formatDate, textLinkClass } from "@/components/ui";

type Props = {
  basePath: string;
  review: LiteratureReview;
  group: { id: string; name: string };
  linkedProject: { id: string; title: string } | null;
  linkedSubmission?: { id: string; title: string } | null;
  approverName: string | null;
  lockerName: string | null;
  activeTab:
    | "topic"
    | "protocol"
    | "searches"
    | "screening"
    | "studies"
    | "landscape"
    | "synthesis"
    | "manuscript"
    | "manage";
};

export function ReviewHeader({
  basePath,
  review,
  group,
  linkedProject,
  linkedSubmission,
  approverName,
  lockerName,
  activeTab,
}: Props) {
  const currentIdx = REVIEW_PHASES.indexOf(review.phase);
  const features = resolveReviewFeatures(review.enabledFeatures);
  const tabClass = (active: boolean) =>
    cn(
      "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
      active ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
    );

  return (
    <div className="mb-6">
      <LiveRefresh scopes={[`review:${review.id}`]} />
      <Link href={`${basePath}/reviews`} className={textLinkClass}>
        ← All reviews
      </Link>

      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold text-slate-900">{review.title}</h1>
            <ReviewPhaseBadge phase={review.phase} />
            {review.archivedAt && <span className="text-xs font-semibold text-amber-700">Archived</span>}
            {review.researchArea && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                {review.researchArea}
              </span>
            )}
          </div>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">{review.topic}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            <span>
              Group:{" "}
              <Link href={`${basePath}/groups/${group.id}`} className="font-medium text-indigo-600 hover:text-indigo-700">
                {group.name}
              </Link>
            </span>
            {linkedProject && (
              <span>
                Linked project:{" "}
                <Link
                  href={`${basePath}/projects/${linkedProject.id}`}
                  className="font-medium text-indigo-600 hover:text-indigo-700"
                >
                  {linkedProject.title}
                </Link>
              </span>
            )}
            {linkedSubmission && (
              <span>
                Linked submission:{" "}
                <Link
                  href={`${basePath}/submissions/${linkedSubmission.id}`}
                  className="font-medium text-emerald-700 hover:text-emerald-800"
                >
                  {linkedSubmission.title}
                </Link>
              </span>
            )}
            {review.topicApprovedAt && (
              <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800 ring-1 ring-emerald-200 ring-inset">
                ✓ Topic approved{approverName ? ` by ${approverName}` : ""} on {formatDate(review.topicApprovedAt)}
              </span>
            )}
            {review.protocolLockedAt && (
              <span className="inline-flex rounded-full bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700 ring-1 ring-indigo-200 ring-inset">
                🔒 Protocol locked{lockerName ? ` by ${lockerName}` : ""} on {formatDate(review.protocolLockedAt)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Two-phase stepper separating Exploratory Investigation from Formal Systematic Review */}
      <div className="mt-4 rounded-lg border border-slate-200 bg-surface p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="font-semibold tracking-wide text-slate-500 uppercase">Phase 1</span>
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 font-medium ring-1 ring-inset",
                currentIdx === 0
                  ? "bg-indigo-600 text-white ring-indigo-600"
                  : "bg-indigo-50 text-indigo-700 ring-indigo-200",
              )}
            >
              {currentIdx > 0 ? "✓ " : ""}Exploratory
            </span>
          </div>
          <span className="text-slate-300" aria-hidden>
            |
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold tracking-wide text-slate-500 uppercase">Phase 2 · Formal</span>
            {REVIEW_PHASES.slice(1).map((phase, offset) => {
              const idx = offset + 1;
              const state = idx < currentIdx ? "done" : idx === currentIdx ? "current" : "todo";
              return (
                <span
                  key={phase}
                  aria-current={state === "current" ? "step" : undefined}
                  title={REVIEW_PHASE_META[phase].stepNote}
                  className={cn(
                    "rounded-full px-2.5 py-0.5 font-medium ring-1 ring-inset",
                    state === "done" && "bg-indigo-50 text-indigo-700 ring-indigo-200",
                    state === "current" && "bg-indigo-600 text-white ring-indigo-600",
                    state === "todo" && "bg-surface text-slate-400 ring-slate-200",
                  )}
                >
                  {state === "done" ? "✓ " : ""}
                  {REVIEW_PHASE_META[phase].label}
                </span>
              );
            })}
          </div>
        </div>
      </div>

      <nav aria-label="Review sections" className="mt-4 flex flex-wrap gap-1 border-b border-slate-200 pb-2 print:hidden">
        <Link
          href={`${basePath}/reviews/${review.id}`}
          aria-current={activeTab === "topic" ? "page" : undefined}
          className={tabClass(activeTab === "topic")}
        >
          {features.topicCoaching ? "Topic & Checklists" : "Overview"}
        </Link>
        <Link
          href={`${basePath}/reviews/${review.id}/protocol`}
          aria-current={activeTab === "protocol" ? "page" : undefined}
          className={tabClass(activeTab === "protocol")}
        >
          Protocol
        </Link>
        <Link
          href={`${basePath}/reviews/${review.id}/searches`}
          aria-current={activeTab === "searches" ? "page" : undefined}
          className={tabClass(activeTab === "searches")}
        >
          Searches
        </Link>
        <Link
          href={`${basePath}/reviews/${review.id}/screening`}
          aria-current={activeTab === "screening" ? "page" : undefined}
          className={tabClass(activeTab === "screening")}
        >
          Screening
        </Link>
        <Link
          href={`${basePath}/reviews/${review.id}/studies`}
          aria-current={activeTab === "studies" ? "page" : undefined}
          className={tabClass(activeTab === "studies")}
        >
          Extraction
        </Link>
        {features.landscapeGaps && (
          <Link
            href={`${basePath}/reviews/${review.id}/landscape`}
            aria-current={activeTab === "landscape" ? "page" : undefined}
            className={tabClass(activeTab === "landscape")}
          >
            Landscape &amp; Gaps
          </Link>
        )}
        <Link
          href={`${basePath}/reviews/${review.id}/synthesis`}
          aria-current={activeTab === "synthesis" ? "page" : undefined}
          className={tabClass(activeTab === "synthesis")}
        >
          {features.qualityAppraisal ? "Quality & Synthesis" : "Synthesis & Export"}
        </Link>
        {features.manuscriptWorkspace && (
          <Link
            href={`${basePath}/reviews/${review.id}/manuscript`}
            aria-current={activeTab === "manuscript" ? "page" : undefined}
            className={tabClass(activeTab === "manuscript")}
          >
            Manuscript &amp; Venues
          </Link>
        )}
        {features.recordManager && (
          <Link
            href={`${basePath}/reviews/${review.id}/manage`}
            aria-current={activeTab === "manage" ? "page" : undefined}
            className={tabClass(activeTab === "manage")}
          >
            Manage records
          </Link>
        )}
      </nav>
    </div>
  );
}
