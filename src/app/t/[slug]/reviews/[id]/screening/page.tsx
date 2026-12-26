// =============================================================
// SCREENING QUEUE, CONFLICTS & LIVE PRISMA 2020
// (/t/[slug]/reviews/[id]/screening)
// Implements server-side dual-blind vote blinding, Cohen's κ,
// mandatory full-text exclusion reasons, and PRISMA 2020 checklist.
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  libraryReferences,
  projects,
  reviewChecklists,
  reviewCriteria,
  reviewQuestions,
  reviewScreeningVotes,
  reviewSearches,
  reviewStudies,
  users,
} from "@/db/schema";
import {
  FULL_TEXT_STATUS_LABELS,
  PRISMA_2020_ITEMS,
  computePrismaCounts,
  computeReviewerStageIrr,
  evaluateDualBlindStage,
  prismaChecklistRows,
  type StageIrrResult,
} from "@/lib/prisma";
import { normalizeDoi } from "@/lib/bibtex";
import { getTenantReviewAccess } from "@/lib/reviews";
import { requireTenantAccess } from "@/lib/tenant";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { PrintButton } from "@/components/print-button";
import { SubmitButton } from "@/components/submit-button";
import { Button, Card, EmptyState, FilterLinks, ProgressBar, cn } from "@/components/ui";
import { ReviewHeader } from "../review-header";
import { updateFullTextStatus, updatePrismaChecklistItem } from "./actions";
import { PrismaDiagram } from "./prisma-diagram";
import { ConflictResolveForm, ScreeningVoteForm } from "./screening-workbench";

export const metadata = { title: "Screening & PRISMA" };

export default async function ReviewScreeningPage(props: PageProps<"/t/[slug]/reviews/[id]/screening">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canManage, canContribute } = access;
  const isDualBlind = review.screeningMode === "dual_blind";
  const viewParam = textParam((await props.searchParams).view);
  const activeView = ["ta", "ft", "conflicts", "decided", "prisma"].includes(viewParam) ? viewParam : "ta";

  const [searches, studies, votes, criteria, rqs, initialPrismaChecklist, [linkedProject], [approver], [locker]] =
    await Promise.all([
      db
        .select({
          phase: reviewSearches.phase,
          recordsRetrieved: reviewSearches.recordsRetrieved,
          duplicatesRemoved: reviewSearches.duplicatesRemoved,
        })
        .from(reviewSearches)
        .where(and(eq(reviewSearches.tenantId, ctx.tenant.id), eq(reviewSearches.reviewId, review.id))),
      db
        .select({
          id: reviewStudies.id,
          paperCode: reviewStudies.paperCode,
          pool: reviewStudies.pool,
          discoveryMethod: reviewStudies.discoveryMethod,
          isReview: reviewStudies.isReview,
          isFoundational: reviewStudies.isFoundational,
          isPrimary: reviewStudies.isPrimary,
          abstract: reviewStudies.abstract,
          screeningStage: reviewStudies.screeningStage,
          finalDecision: reviewStudies.finalDecision,
          fullTextStatus: reviewStudies.fullTextStatus,
          exclusionCriterionId: reviewStudies.exclusionCriterionId,
          exclusionReason: reviewStudies.exclusionReason,
          rqIds: reviewStudies.rqIds,
          title: libraryReferences.title,
          authors: libraryReferences.authors,
          year: libraryReferences.year,
          venue: libraryReferences.venue,
          doi: libraryReferences.doi,
        })
        .from(reviewStudies)
        .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
        .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)))
        .orderBy(asc(reviewStudies.paperCode)),
      db
        .select({
          id: reviewScreeningVotes.id,
          studyId: reviewScreeningVotes.studyId,
          stage: reviewScreeningVotes.stage,
          reviewerId: reviewScreeningVotes.reviewerId,
          reviewerName: users.name,
          vote: reviewScreeningVotes.vote,
          criterionId: reviewScreeningVotes.criterionId,
          reason: reviewScreeningVotes.reason,
        })
        .from(reviewScreeningVotes)
        .innerJoin(users, eq(reviewScreeningVotes.reviewerId, users.id))
        .where(and(eq(reviewScreeningVotes.tenantId, ctx.tenant.id), eq(reviewScreeningVotes.reviewId, review.id)))
        .orderBy(asc(reviewScreeningVotes.reviewerId), asc(reviewScreeningVotes.decidedAt)),
      db
        .select()
        .from(reviewCriteria)
        .where(eq(reviewCriteria.reviewId, review.id))
        .orderBy(asc(reviewCriteria.position)),
      db
        .select()
        .from(reviewQuestions)
        .where(eq(reviewQuestions.reviewId, review.id))
        .orderBy(asc(reviewQuestions.position)),
      db
        .select()
        .from(reviewChecklists)
        .where(and(eq(reviewChecklists.reviewId, review.id), eq(reviewChecklists.kind, "prisma_2020")))
        .orderBy(asc(reviewChecklists.position)),
      review.projectId
        ? db.select({ id: projects.id, title: projects.title }).from(projects).where(eq(projects.id, review.projectId))
        : Promise.resolve([]),
      review.topicApprovedById
        ? db.select({ name: users.name }).from(users).where(eq(users.id, review.topicApprovedById))
        : Promise.resolve([]),
      review.protocolLockedById
        ? db.select({ name: users.name }).from(users).where(eq(users.id, review.protocolLockedById))
        : Promise.resolve([]),
    ]);

  // Seed the 27 PRISMA 2020 checklist rows lazily only when missing (avoids write-on-GET)
  let prismaChecklist = initialPrismaChecklist;
  if (prismaChecklist.length === 0) {
    await db
      .insert(reviewChecklists)
      .values(prismaChecklistRows(review.id))
      .onConflictDoNothing();
    prismaChecklist = await db
      .select()
      .from(reviewChecklists)
      .where(and(eq(reviewChecklists.reviewId, review.id), eq(reviewChecklists.kind, "prisma_2020")))
      .orderBy(asc(reviewChecklists.position));
  }

  const exclusionCriteria = criteria.filter((c) => c.kind === "exclusion");
  const criteriaById = new Map(criteria.map((c) => [c.id, { code: c.code, description: c.description }]));
  const prismaCounts = computePrismaCounts(searches, studies, criteriaById);

  const formalStudies = studies.filter((s) => s.pool === "formal");
  const votesByStudyStage = (studyId: string, stage: "title_abstract" | "full_text") =>
    votes.filter((v) => v.studyId === studyId && v.stage === stage);

  // Per-stage inter-rater reliability (canonical Cohen's κ for 2 raters, Fleiss' κ for ≥3 raters)
  const formalStudyIds = new Set(formalStudies.map((s) => s.id));
  const taIrr = computeReviewerStageIrr(
    votes.filter((v) => v.stage === "title_abstract" && formalStudyIds.has(v.studyId)),
  );
  const ftIrr = computeReviewerStageIrr(
    votes.filter((v) => v.stage === "full_text" && formalStudyIds.has(v.studyId)),
  );

  const formatIrr = (prefix: string, irr: StageIrrResult) => {
    if (irr.n === 0) return null;
    const pct = irr.observedAgreement !== null ? `${Math.round(irr.observedAgreement * 100)}%` : "";
    const sym = irr.method === "fleiss" ? "Fleiss κ" : "κ";
    if (irr.kappa === null) {
      return `${prefix} ${pct} agree (${sym} undef., n=${irr.n})`;
    }
    return `${prefix} ${sym} = ${irr.kappa.toFixed(2)} (${pct}, ${irr.label}, n=${irr.n})`;
  };

  const conflictStudies: {
    study: (typeof formalStudies)[number];
    stage: "title_abstract" | "full_text";
    stageVotes: typeof votes;
    reasonConflict?: boolean;
  }[] = [];

  if (isDualBlind) {
    for (const s of formalStudies) {
      if (s.finalDecision !== "pending") continue;
      const stage = s.screeningStage;
      const sv = votesByStudyStage(s.id, stage);
      if (sv.length >= 2) {
        const evalRes = evaluateDualBlindStage(sv);
        const distinctEcs = new Set(sv.map((v) => v.criterionId).filter(Boolean));
        const hasEcConflict = stage === "full_text" && evalRes.status === "agreed_exclude" && distinctEcs.size > 1;
        if (evalRes.status === "conflict" || hasEcConflict) {
          conflictStudies.push({ study: s, stage, stageVotes: sv, reasonConflict: hasEcConflict });
        }
      }
    }
  }
  const conflictStudyIds = new Set(conflictStudies.map((c) => c.study.id));

  const taQueue = formalStudies.filter(
    (s) => s.finalDecision === "pending" && s.screeningStage === "title_abstract" && !conflictStudyIds.has(s.id),
  );
  const ftQueue = formalStudies.filter(
    (s) =>
      s.finalDecision === "pending" &&
      s.screeningStage === "full_text" &&
      s.fullTextStatus !== "not_retrieved" &&
      !conflictStudyIds.has(s.id),
  );
  const decidedList = formalStudies.filter(
    (s) => s.finalDecision !== "pending" || (s.screeningStage === "full_text" && s.fullTextStatus === "not_retrieved"),
  );
  const prismaDone = prismaChecklist.filter((i) => i.done).length;
  const prismaSectionByKey = new Map(PRISMA_2020_ITEMS.map((i) => [i.key, i.section]));

  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={linkedProject ?? null}
        approverName={approver?.name ?? null}
        lockerName={locker?.name ?? null}
        activeTab="screening"
      />

      <div className="space-y-5">
        {prismaCounts.exploratoryCount > 0 && (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <strong>Exploratory separation (§11):</strong> {prismaCounts.exploratoryCount} exploratory stud
            {prismaCounts.exploratoryCount === 1 ? "y is" : "ies are"} excluded from the formal screening queue and
            PRISMA inclusion counts. Promote them on{" "}
            <Link href={`${ctx.basePath}/reviews/${review.id}/searches?pool=exploratory`} className="underline">
              Searches &amp; Import
            </Link>{" "}
            to screen them formally.
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <FilterLinks
            label="Screening views"
            items={[
              {
                href: `${ctx.basePath}/reviews/${review.id}/screening?view=ta`,
                label: `Title & Abstract (${taQueue.length})`,
                active: activeView === "ta",
              },
              {
                href: `${ctx.basePath}/reviews/${review.id}/screening?view=ft`,
                label: `Full-text (${ftQueue.length})`,
                active: activeView === "ft",
              },
              ...(isDualBlind
                ? [
                    {
                      href: `${ctx.basePath}/reviews/${review.id}/screening?view=conflicts`,
                      label: `Conflicts (${conflictStudies.length})`,
                      active: activeView === "conflicts",
                    },
                  ]
                : []),
              {
                href: `${ctx.basePath}/reviews/${review.id}/screening?view=decided`,
                label: `Decided (${decidedList.length})`,
                active: activeView === "decided",
              },
              {
                href: `${ctx.basePath}/reviews/${review.id}/screening?view=prisma`,
                label: "PRISMA 2020",
                active: activeView === "prisma",
              },
            ]}
          />
          {isDualBlind && (
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
              Dual-blind ·{" "}
              {[formatIrr("T/A", taIrr), formatIrr("FT", ftIrr)].filter(Boolean).join(" · ") ||
                "κ pending (≥2 votes needed)"}
            </span>
          )}
        </div>

        {/* ---------- Stage 1 & Stage 2 Screening Queue ---------- */}
        {(activeView === "ta" || activeView === "ft") && (
          <div className="space-y-4">
            {(activeView === "ta" ? taQueue : ftQueue).length === 0 ? (
              <EmptyState>
                No formal studies pending at the {activeView === "ta" ? "title & abstract" : "full-text"} stage.
              </EmptyState>
            ) : (
              (activeView === "ta" ? taQueue : ftQueue).map((study) => {
                const stage = activeView === "ta" ? "title_abstract" : "full_text";
                const stageVotes = votesByStudyStage(study.id, stage);
                const myVote = stageVotes.find((v) => v.reviewerId === ctx.user.id) ?? null;
                const evalState = evaluateDualBlindStage(stageVotes);
                const showOtherVotes = !isDualBlind || (!!myVote && evalState.status !== "awaiting_second");

                return (
                  <Card key={study.id}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                            {study.paperCode}
                          </code>
                          <h2 className="font-semibold text-slate-900">{study.title}</h2>
                        </div>
                        <p className="mt-1 text-xs text-slate-600">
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
                      </div>

                      {isDualBlind && (
                        <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">
                          {evalState.status === "awaiting_votes" && "0 votes"}
                          {evalState.status === "awaiting_second" &&
                            (myVote
                              ? "Waiting for 2nd reviewer"
                              : "1 vote recorded (hidden until you vote)")}
                          {evalState.status === "conflict" && "Conflict — needs resolution"}
                        </span>
                      )}
                    </div>

                    {study.abstract && (
                      <p className="mt-2 rounded bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-700">
                        {study.abstract}
                      </p>
                    )}

                    {/* Server-enforced blinding: NEVER render peer votes before current user votes in dual-blind mode */}
                    {showOtherVotes && stageVotes.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2 text-xs">
                        {stageVotes.map((v) => (
                          <span key={v.id} className="rounded-full border border-slate-200 bg-surface px-2.5 py-0.5 text-slate-700">
                            {v.reviewerName}: <strong className="capitalize">{v.vote}</strong>
                          </span>
                        ))}
                      </div>
                    )}

                    {canContribute ? (
                      <ScreeningVoteForm
                        tenantSlug={ctx.tenant.slug}
                        reviewId={review.id}
                        studyId={study.id}
                        paperCode={study.paperCode}
                        stage={stage}
                        exclusionCriteria={exclusionCriteria}
                        researchQuestions={rqs}
                        existingVote={
                          myVote ? { vote: myVote.vote, criterionId: myVote.criterionId, reason: myVote.reason } : null
                        }
                        existingRqIds={study.rqIds}
                      />
                    ) : (
                      <p className="mt-3 text-xs text-slate-500">Read-only access — screening votes are disabled.</p>
                    )}

                    {stage === "full_text" && canContribute && (
                      <ActionForm
                        action={updateFullTextStatus}
                        success="Updated"
                        className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs"
                      >
                        <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                        <input type="hidden" name="reviewId" value={review.id} />
                        <input type="hidden" name="studyId" value={study.id} />
                        <span className="font-medium text-slate-600">Full-text retrieval:</span>
                        <select
                          name="fullTextStatus"
                          defaultValue={study.fullTextStatus}
                          aria-label={`Full-text status for ${study.paperCode}`}
                          className="rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                        >
                          {Object.entries(FULL_TEXT_STATUS_LABELS).map(([val, label]) => (
                            <option key={val} value={val}>
                              {label}
                            </option>
                          ))}
                        </select>
                        <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs">
                          Save status
                        </SubmitButton>
                        {(!isDualBlind || canManage) && (
                          <Button
                            type="submit"
                            name="markBackground"
                            value="1"
                            variant="ghost"
                            className="ml-auto px-2.5 py-1 text-xs text-slate-600"
                          >
                            Mark background only
                          </Button>
                        )}
                      </ActionForm>
                    )}
                  </Card>
                );
              })
            )}
          </div>
        )}

        {/* ---------- Conflicts Tab (dual-blind) ---------- */}
        {activeView === "conflicts" && isDualBlind && (
          <div className="space-y-4">
            {conflictStudies.length === 0 ? (
              <EmptyState>No screening conflicts right now.</EmptyState>
            ) : (
              conflictStudies.map(({ study, stage, stageVotes, reasonConflict }) => {
                const canSeeVotes = canManage || stageVotes.some((v) => v.reviewerId === ctx.user.id);
                return (
                <Card key={study.id} className="border-amber-200">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                      {study.paperCode}
                    </code>
                    <h2 className="font-semibold text-slate-900">{study.title}</h2>
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                      {stage === "title_abstract" ? "Title & Abstract" : "Full-text"}{" "}
                      {reasonConflict ? "exclusion reason conflict" : "conflict"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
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
                  {canSeeVotes ? (
                    <ul className="mt-2 space-y-1 text-xs text-slate-700">
                      {stageVotes.map((v) => (
                        <li key={v.id}>
                          <strong>{v.reviewerName}</strong>: <span className="capitalize">{v.vote}</span>
                          {v.criterionId && criteriaById.has(v.criterionId) && (
                            <> ({criteriaById.get(v.criterionId)!.code})</>
                          )}
                          {v.reason && <> — {v.reason}</>}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs italic text-slate-500">
                      Individual reviewer votes are hidden (dual-blind) — only voting reviewers and managers can inspect them.
                    </p>
                  )}
                  {canManage ? (
                    <ConflictResolveForm
                      tenantSlug={ctx.tenant.slug}
                      reviewId={review.id}
                      studyId={study.id}
                      stage={stage}
                      exclusionCriteria={exclusionCriteria}
                      researchQuestions={rqs}
                    />
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">Waiting for supervisor/admin to resolve this conflict.</p>
                  )}
                </Card>
                );
              })
            )}
          </div>
        )}

        {/* ---------- Decided List ---------- */}
        {activeView === "decided" && (
          <Card>
            <h2 className="font-semibold text-slate-900">Decided studies ({decidedList.length})</h2>
            {decidedList.length === 0 ? (
              <div className="mt-3">
                <EmptyState>No screening decisions finalized yet.</EmptyState>
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100" aria-label="Decided studies">
                {decidedList.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                          {s.paperCode}
                        </code>
                        <span className="font-medium text-slate-900">{s.title}</span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {s.exclusionCriterionId && criteriaById.has(s.exclusionCriterionId)
                          ? `${criteriaById.get(s.exclusionCriterionId)!.code}: ${criteriaById.get(s.exclusionCriterionId)!.description}`
                          : s.exclusionReason || null}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-xs font-medium",
                        s.finalDecision === "included" && "bg-emerald-50 text-emerald-800",
                        s.finalDecision === "background_only" && "bg-slate-100 text-slate-700",
                        s.finalDecision === "pending" && s.fullTextStatus === "not_retrieved" && "bg-amber-50 text-amber-800",
                        (s.finalDecision === "excluded_ta" || s.finalDecision === "excluded_ft") &&
                          "bg-rose-50 text-rose-700",
                      )}
                    >
                      {s.finalDecision === "pending" && s.fullTextStatus === "not_retrieved"
                        ? "not retrieved"
                        : s.finalDecision.replace(/_/g, " ")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {/* ---------- PRISMA 2020 Diagram & 27-item Checklist ---------- */}
        {activeView === "prisma" && (
          <div className="space-y-6">
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-slate-900">PRISMA 2020 flow diagram (§23)</h2>
                  <p className="text-xs text-slate-500">
                    Computed live from formal searches, deduplication counts, screening decisions, and exclusion reasons.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 print:hidden">
                  <a
                    href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=prisma-svg`}
                    download
                    className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Download SVG
                  </a>
                  <a
                    href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=bib&pool=included`}
                    download
                    className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Export included (.bib)
                  </a>
                  <a
                    href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=ris&pool=included`}
                    download
                    className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Export included (.ris)
                  </a>
                  <PrintButton />
                </div>
              </div>
              <PrismaDiagram counts={prismaCounts} />
            </Card>

            <Card>
              <h2 className="font-semibold text-slate-900">PRISMA 2020 reporting checklist (27 items)</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Track where each item is reported in your manuscript. PRISMA is a reporting guideline, not a quality score.
              </p>
              <div className="mt-3">
                <ProgressBar done={prismaDone} total={prismaChecklist.length} label="PRISMA 2020 checklist progress" />
              </div>
              <ul className="mt-3 divide-y divide-slate-100" aria-label="PRISMA 2020 checklist">
                {prismaChecklist.map((item) => (
                  <li key={item.id} className="space-y-2 py-2.5 text-sm">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                          {prismaSectionByKey.get(item.itemKey) ?? "Item"}
                        </span>
                        <span className={item.done ? "text-slate-500 line-through" : "text-slate-800"}>
                          {item.label}
                        </span>
                      </div>
                      {canContribute && (
                        <ActionForm
                          action={updatePrismaChecklistItem}
                          success={item.done ? "Unchecked" : "Checked"}
                        >
                          <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                          <input type="hidden" name="reviewId" value={review.id} />
                          <input type="hidden" name="itemId" value={item.id} />
                          <input type="hidden" name="mode" value="toggle" />
                          <Button
                            type="submit"
                            variant="secondary"
                            aria-pressed={item.done}
                            aria-label={item.done ? `Uncheck PRISMA: ${item.label}` : `Check PRISMA: ${item.label}`}
                            className={cn(
                              "px-2 py-1 text-xs",
                              item.done && "border-emerald-200 bg-emerald-50 text-emerald-800",
                            )}
                          >
                            {item.done ? "✓ Done" : "Mark"}
                          </Button>
                        </ActionForm>
                      )}
                    </div>
                    {canContribute ? (
                      <ActionForm
                        action={updatePrismaChecklistItem}
                        success="Location note saved"
                        className="flex flex-wrap items-center gap-2 print:hidden"
                      >
                        <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                        <input type="hidden" name="reviewId" value={review.id} />
                        <input type="hidden" name="itemId" value={item.id} />
                        <input type="hidden" name="mode" value="note" />
                        <input
                          type="text"
                          name="note"
                          defaultValue={item.note ?? ""}
                          placeholder="Reported location (e.g. Section 2.2, p. 4)"
                          aria-label={`Location note for ${item.label}`}
                          className="min-w-0 flex-1 rounded-md border border-slate-300 bg-surface px-2.5 py-1 text-xs text-slate-900"
                        />
                        <SubmitButton variant="ghost" className="px-2 py-1 text-xs text-indigo-600">
                          Save note
                        </SubmitButton>
                      </ActionForm>
                    ) : (
                      item.note && <p className="text-xs text-slate-500">Location: {item.note}</p>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
