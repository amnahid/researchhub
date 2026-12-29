import { ReviewNavigation } from "./workspace";
import Link from "next/link";
import { type LiteratureReview } from "@/db/schema";
import { REVIEW_PHASE_META, resolveReviewFeatures } from "@/lib/review-templates";
import { LiveRefresh } from "@/components/live";
import { formatDate } from "@/components/ui";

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
    | "explore"
    | "protocol"
    | "searches"
    | "screening"
    | "studies"
    | "landscape"
    | "synthesis"
    | "reporting"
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
  const currentPhase = REVIEW_PHASE_META[review.phase];
  const features = resolveReviewFeatures(review.enabledFeatures);
  const explore: [string, string][] = [
    ["", "Overview"],
    ["/explore", "Explore"],
  ];
  if (features.topicCoaching) explore.push(["#topic", "Topic & Checklists"]);
  if (features.landscapeGaps) explore.push(["/landscape", "Landscape & Gaps"]);
  explore.push(["/protocol", "Protocol"]);
  const conduct: [string, string][] = [
    ["/searches", "Searches"],
    ["/screening", "Screening"],
    ["/studies", "Extraction"],
  ];
  if (features.recordManager) conduct.push(["/manage", "Manage records"]);
  const report: [string, string][] = [
    ["/synthesis", features.qualityAppraisal ? "Quality & Synthesis" : "Synthesis & Export"],
    ["/reporting", "Reporting & PRISMA"],
  ];
  if (features.manuscriptWorkspace) report.push(["/manuscript", "Manuscript & Venues"]);

  return (
    <div className={activeTab === "screening" ? "mb-3" : "mb-6"}>
      <LiveRefresh scopes={[`review:${review.id}`]} />
      <ReviewNavigation
        groups={[
          ["01  Explore", explore],
          ["02  Conduct", conduct],
          ["03  Report", report],
        ]}
        active={activeTab === "topic" ? "" : "/" + activeTab}
        note={currentPhase.stepNote}
      />
      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              className={
                activeTab === "screening"
                  ? "max-w-full truncate text-lg font-semibold md:max-w-[65%]"
                  : "text-2xl font-semibold text-slate-900"
              }
              title={review.title}
            >
              {review.title}
            </h1>
            <span
              aria-current="step"
              className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700"
            >
              Current · {currentPhase.label}
            </span>
            {review.archivedAt && <span className="text-xs font-semibold text-amber-700">Archived</span>}
            {review.researchArea && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                {review.researchArea}
              </span>
            )}
          </div>
          {activeTab !== "screening" && (
            <>
              <p className="mt-1 max-w-3xl text-sm text-slate-600">{review.topic}</p>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                <span>
                  Group:{" "}
                  <Link
                    href={`${basePath}/groups/${group.id}`}
                    className="font-medium text-indigo-600 hover:text-indigo-700"
                  >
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
            </>
          )}
        </div>
      </div>
    </div>
  );
}
