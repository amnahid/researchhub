import { DraftForm } from "../draft";
import { Criteria } from "../workspace";
import { screeningConflict } from "@/lib/prisma";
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
  groupMembers,
  tenantMemberships,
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
  PRISMA_2020_ITEMS,
  computePrismaCounts,
  computeReviewerStageIrr,
  evaluateDualBlindStage,
  prismaChecklistRows,
  type StageIrrResult,
} from "@/lib/prisma";
import { normalizeDoi } from "@/lib/bibtex";
import { resolveReviewFeatures } from "@/lib/review-templates";
import { getTenantReviewAccess } from "@/lib/reviews";
import { comparePaperCodes } from "@/lib/slr-ux";
import { requireTenantAccess } from "@/lib/tenant";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { PrintButton } from "@/components/print-button";
import { SubmitButton } from "@/components/submit-button";
import { Button, Card, EmptyState, FilterLinks, ProgressBar, cn } from "@/components/ui";
import { ReviewHeader } from "../review-header";
import { assignScreening, updatePrismaChecklistItem } from "./actions";
import { PrismaDiagram } from "./prisma-diagram";
import {
  ConflictResolveForm,
  DecidedStudiesWorkbench,
  ScreeningQueueWorkbench,
  StudyPdfPreviewToggle,
  type DecidedStudyItem,
  type ScreeningQueueItem,
} from "./screening-workbench";

export const metadata = { title: "Screening & PRISMA" };

export default async function ReviewScreeningPage(props: PageProps<"/t/[slug]/reviews/[id]/screening">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canManage, canContribute } = access;
  const features = resolveReviewFeatures(review.enabledFeatures);
  const reviewers = canManage
    ? await db
        .select({ id: users.id, name: users.name })
        .from(groupMembers)
        .innerJoin(users, eq(users.id, groupMembers.userId))
        .innerJoin(
          tenantMemberships,
          and(eq(tenantMemberships.userId, users.id), eq(tenantMemberships.tenantId, ctx.tenant.id)),
        )
        .where(
          and(eq(groupMembers.groupId, group.id), eq(users.disabled, false), eq(tenantMemberships.disabled, false)),
        )
    : [];
  const isDualBlind = review.screeningMode === "dual_blind";
  const viewParam = textParam((await props.searchParams).view);
  const activeView = ["ta", "ft", "conflicts", "decided", "prisma"].includes(viewParam) ? viewParam : "ta";

  const [searches, studies, votes, criteria, rqs, initialPrismaChecklist, [linkedProject], [approver], [locker]] =
    await Promise.all([
      db
        .select({
          sourceType: reviewSearches.sourceType,
          automationRemoved: reviewSearches.automationRemoved,
          otherRemoved: reviewSearches.otherRemoved,
          phase: reviewSearches.phase,
          recordsRetrieved: reviewSearches.recordsRetrieved,
          duplicatesRemoved: reviewSearches.duplicatesRemoved,
          concepts: reviewSearches.concepts,
        })
        .from(reviewSearches)
        .where(and(eq(reviewSearches.tenantId, ctx.tenant.id), eq(reviewSearches.reviewId, review.id))),
      db
        .select({
          id: reviewStudies.id,
          reportGroup: reviewStudies.reportGroup,
          assignedReviewerId: reviewStudies.assignedReviewerId,
          resolutionNote: reviewStudies.resolutionNote,
          resolvedAt: reviewStudies.resolvedAt,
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
          pdfFileName: reviewStudies.pdfFileName,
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

  const prismaChecklist = prismaChecklistRows(review.id).map((template) => {
    const previous = initialPrismaChecklist.find((row) => row.itemKey === template.itemKey);
    return { ...template, id: template.itemKey, done: previous?.done ?? false, note: previous?.note ?? null };
  });
  const exclusionCriteria = criteria.filter((c) => c.kind === "exclusion");
  const criteriaById = new Map(criteria.map((c) => [c.id, { code: c.code, description: c.description }]));
  const prismaCounts = computePrismaCounts(searches, studies, criteriaById);

  const formalStudies = studies
    .filter((s) => s.pool === "formal")
    .sort((a, b) => comparePaperCodes(a.paperCode, b.paperCode));
  const suggestedIncludeTerms = [
    ...new Set(
      searches
        .flatMap((s) => (s.concepts ?? []).flatMap((c) => c.synonyms ?? []))
        .map((t) => t.trim())
        .filter((t) => t.length >= 2),
    ),
  ].slice(0, 12);
  const votesByStudyStage = (studyId: string, stage: "title_abstract" | "full_text") =>
    votes.filter((v) => v.studyId === studyId && v.stage === stage);

  // Per-stage inter-rater reliability (canonical Cohen's κ for 2 raters, Fleiss' κ for ≥3 raters)
  const formalStudyIds = new Set(formalStudies.map((s) => s.id));
  const taIrr = computeReviewerStageIrr(
    votes.filter((v) => v.stage === "title_abstract" && formalStudyIds.has(v.studyId)),
  );
  const ftIrr = computeReviewerStageIrr(votes.filter((v) => v.stage === "full_text" && formalStudyIds.has(v.studyId)));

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
        const conflict = screeningConflict(sv, stage);
        const hasEcConflict = conflict === "reason";
        if (conflict) {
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

  const eligibility = (
    <Criteria count={criteria.length}>
      {criteria.map((c) => (
        <p className="mt-2" key={c.id}>
          <strong>{c.code}</strong> {c.description}{" "}
          <span className="text-slate-500">{[c.domain, c.applicability].filter(Boolean).join(" · ")}</span>
        </p>
      ))}
    </Criteria>
  );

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

      <div className="space-y-3">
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

        {!review.protocolLockedAt && (
          <Card>
            Formal screening requires a locked protocol.{" "}
            <Link className="underline" href={`${ctx.basePath}/reviews/${review.id}/protocol`}>
              Open protocol
            </Link>
          </Card>
        )}
        {(activeView === "decided" || activeView === "conflicts") && eligibility}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600 print:hidden">
          {formalStudies.length > 0 && activeView !== "prisma" && (
            <>
              <progress
                className="h-1.5 w-24 accent-indigo-600"
                aria-label="Formal screening progress"
                value={decidedList.length}
                max={formalStudies.length}
              />
              <span>
                {decidedList.length} of {formalStudies.length} decided or unavailable
              </span>
            </>
          )}
          {prismaCounts.exploratoryCount > 0 && (
            <Link
              className="text-indigo-700 underline"
              href={`${ctx.basePath}/reviews/${review.id}/searches?pool=exploratory`}
            >
              {prismaCounts.exploratoryCount} exploratory · outside formal counts
            </Link>
          )}
          {canManage && formalStudies.length > 0 && activeView !== "prisma" && (
            <details className="ml-auto open:w-full open:rounded-lg open:border open:border-slate-200 open:bg-surface open:p-3">
              <summary className="cursor-pointer font-medium">Reviewer workload and assignment</summary>
              <p className="my-2 text-xs">Assignments organize work. A second independent reviewer can still vote.</p>
              {reviewers.map((person) => {
                const assigned = formalStudies.filter((s) => s.assignedReviewerId === person.id);
                return (
                  <p key={person.id}>
                    {person.name} · {assigned.filter((s) => s.finalDecision !== "pending").length} of {assigned.length}{" "}
                    assigned studies decided
                  </p>
                );
              })}
              <ActionForm action={assignScreening} className="mt-3 flex flex-wrap items-end gap-2">
                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                <input type="hidden" name="reviewId" value={review.id} />
                <label>
                  Study
                  <select name="studyId" className="block max-w-52 rounded border bg-surface p-2">
                    {formalStudies
                      .filter((s) => s.finalDecision === "pending")
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.paperCode} ·{" "}
                          {reviewers.find((person) => person.id === s.assignedReviewerId)?.name ?? "Unassigned"} ·{" "}
                          {s.title}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Reviewer
                  <select name="reviewerId" className="block rounded border bg-surface p-2">
                    <option value="">Unassigned</option>
                    {reviewers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <SubmitButton variant="secondary">Save assignment</SubmitButton>
              </ActionForm>
            </details>
          )}
        </div>
        {/* ---------- Stage 1 & Stage 2 Screening Queue ---------- */}
        {(activeView === "ta" || activeView === "ft") &&
          (() => {
            const stage = activeView === "ta" ? ("title_abstract" as const) : ("full_text" as const);
            const rawQueue = activeView === "ta" ? taQueue : ftQueue;
            const queueItems: ScreeningQueueItem[] = rawQueue.map((study) => {
              const stageVotes = votesByStudyStage(study.id, stage);
              const myVote = stageVotes.find((v) => v.reviewerId === ctx.user.id) ?? null;
              const evalState = evaluateDualBlindStage(stageVotes);
              const showOtherVotes = !isDualBlind || (!!myVote && evalState.status !== "awaiting_second");
              return {
                id: study.id,
                paperCode: study.paperCode,
                title: study.title,
                authors: study.authors,
                year: study.year,
                venue: study.venue,
                doi: study.doi,
                abstract: study.abstract,
                fullTextStatus: study.fullTextStatus,
                pdfFileName: study.pdfFileName,
                assignedToMe: study.assignedReviewerId === ctx.user.id,
                rqIds: isDualBlind && !myVote ? [] : study.rqIds,
                myVote: myVote ? { vote: myVote.vote, criterionId: myVote.criterionId, reason: myVote.reason } : null,
                dualBlindStatus: evalState.status,
                visibleVotes: showOtherVotes
                  ? stageVotes.map((v) => ({ id: v.id, reviewerName: v.reviewerName, vote: v.vote }))
                  : [],
              };
            });
            return (
              <ScreeningQueueWorkbench
                key={stage}
                tenantSlug={ctx.tenant.slug}
                basePath={ctx.basePath}
                reviewId={review.id}
                stage={stage}
                isDualBlind={isDualBlind}
                canContribute={canContribute && !!review.protocolLockedAt}
                canManage={canManage}
                eligibility={eligibility}
                items={queueItems}
                exclusionCriteria={exclusionCriteria.filter(
                  (c) => c.applicability !== (stage === "title_abstract" ? "Full text" : "Title and abstract"),
                )}
                researchQuestions={rqs}
                suggestedIncludeTerms={suggestedIncludeTerms}
              />
            );
          })()}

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
                    {study.pdfFileName && (
                      <StudyPdfPreviewToggle
                        tenantSlug={ctx.tenant.slug}
                        reviewId={review.id}
                        studyId={study.id}
                        paperCode={study.paperCode}
                        pdfFileName={study.pdfFileName}
                      />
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
                        Individual reviewer votes are hidden (dual-blind) — only voting reviewers and managers can
                        inspect them.
                      </p>
                    )}
                    {canManage ? (
                      <ConflictResolveForm
                        tenantSlug={ctx.tenant.slug}
                        reviewId={review.id}
                        studyId={study.id}
                        stage={stage}
                        exclusionCriteria={exclusionCriteria.filter(
                          (c) => c.applicability !== (stage === "title_abstract" ? "Full text" : "Title and abstract"),
                        )}
                        researchQuestions={rqs}
                      />
                    ) : (
                      <p className="mt-2 text-xs text-slate-500">
                        Waiting for supervisor/admin to resolve this conflict.
                      </p>
                    )}
                  </Card>
                );
              })
            )}
          </div>
        )}

        {/* ---------- Decided List ---------- */}
        {activeView === "decided" && (
          <DecidedStudiesWorkbench
            tenantSlug={ctx.tenant.slug}
            basePath={ctx.basePath}
            reviewId={review.id}
            canReopen={!!review.protocolLockedAt && canContribute && (!isDualBlind || canManage)}
            studies={decidedList.map(
              (s): DecidedStudyItem => ({
                id: s.id,
                paperCode: s.paperCode,
                title: s.title,
                authors: s.authors,
                year: s.year,
                venue: s.venue,
                finalDecision: s.finalDecision,
                fullTextStatus: s.fullTextStatus,
                screeningStage: s.screeningStage,
                resolutionNote: s.resolutionNote,
                exclusionSummary:
                  s.exclusionCriterionId && criteriaById.has(s.exclusionCriterionId)
                    ? `${criteriaById.get(s.exclusionCriterionId)!.code}: ${criteriaById.get(s.exclusionCriterionId)!.description}`
                    : s.exclusionReason || null,
                pdfFileName: s.pdfFileName,
              }),
            )}
          />
        )}

        {/* ---------- PRISMA 2020 Diagram & 42-item Checklist ---------- */}
        {activeView === "prisma" && (
          <div className="space-y-6">
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-slate-900">PRISMA 2020 flow diagram (§23)</h2>
                  <p className="text-xs text-slate-500">
                    Computed live from formal searches, deduplication counts, screening decisions, and exclusion
                    reasons.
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
                  <a
                    className="p-2 text-xs underline"
                    href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=csv-exclusions`}
                  >
                    Excluded reports (16b)
                  </a>
                  {features.prismaChecklist && (
                    <a
                      className="p-2 text-xs underline"
                      href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=csv-prisma`}
                    >
                      Checklist CSV
                    </a>
                  )}
                  <PrintButton />
                </div>
              </div>
              <PrismaDiagram counts={prismaCounts} />
            </Card>

            {features.prismaChecklist ? (
              <Card>
                <h2 className="font-semibold text-slate-900">PRISMA 2020 reporting checklist (42 items)</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Track where each item is reported in your manuscript. PRISMA is a reporting guideline, not a quality
                  score.
                </p>
                <div className="mt-3">
                  <ProgressBar
                    done={prismaDone}
                    total={prismaChecklist.length}
                    label="PRISMA 2020 checklist progress"
                  />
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
                          <ActionForm action={updatePrismaChecklistItem} success={item.done ? "Unchecked" : "Checked"}>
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
                        <DraftForm
                          name={`prisma:${item.id}`}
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
                        </DraftForm>
                      ) : (
                        item.note && <p className="text-xs text-slate-500">Location: {item.note}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            ) : (
              canManage && (
                <p className="text-xs text-slate-500 print:hidden">
                  Optional 42-item PRISMA 2020 checklist is turned off. Enable it under{" "}
                  <Link href={`${ctx.basePath}/reviews/${review.id}`} className="text-indigo-600 underline">
                    Overview → Configure optional SLR modules
                  </Link>{" "}
                  if needed.
                </p>
              )
            )}
          </div>
        )}
      </div>
    </>
  );
}
