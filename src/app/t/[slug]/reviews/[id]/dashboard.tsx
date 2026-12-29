import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  reviewCriteria,
  reviewDecisions,
  reviewDirections,
  reviewEvidencePackages,
  reviewExtractionFields,
  reviewExtractionValues,
  reviewFindings,
  reviewAnswers,
  reviewImportBatches,
  reviewObjectives,
  reviewProtocolImports,
  reviewQuestions,
  reviewScreeningEscalations,
  reviewSearches,
  reviewStudies as studies,
  reviewScreeningVotes as votes,
  submissions,
  type LiteratureReview,
} from "@/db/schema";
import { screeningConflict } from "@/lib/prisma";
import { summarizeProtocolImport } from "@/lib/protocol-import";
import { evaluateProtocolReadiness } from "@/lib/protocol-readiness";
import { NextStep } from "./next-step";

export async function Dashboard({
  review,
  userId,
  canManage,
  canContribute,
  questions,
}: {
  review: LiteratureReview;
  userId: string;
  canManage: boolean;
  canContribute: boolean;
  questions: number;
}) {
  const [
    papers,
    decisions,
    draftImports,
    draftSearchBatches,
    openEscalations,
    directions,
    rqs,
    criteria,
    objectives,
    extFields,
    searches,
    extValues,
    flaggedFindings,
    flaggedAnswers,
    evidencePackages,
    linkedSubmissionRows,
    latestDecisionRows,
  ] = await Promise.all([
    db
      .select({
        id: studies.id,
        stage: studies.screeningStage,
        decision: studies.finalDecision,
        retrieval: studies.fullTextStatus,
        pdfFileName: studies.pdfFileName,
        assigned: studies.assignedReviewerId,
      })
      .from(studies)
      .where(and(eq(studies.reviewId, review.id), eq(studies.tenantId, review.tenantId), eq(studies.pool, "formal"))),
    db
      .select()
      .from(votes)
      .where(and(eq(votes.reviewId, review.id), eq(votes.tenantId, review.tenantId))),
    db
      .select({ status: reviewProtocolImports.status, items: reviewProtocolImports.items })
      .from(reviewProtocolImports)
      .where(and(eq(reviewProtocolImports.reviewId, review.id), eq(reviewProtocolImports.tenantId, review.tenantId))),
    db
      .select({ id: reviewImportBatches.id })
      .from(reviewImportBatches)
      .where(
        and(
          eq(reviewImportBatches.reviewId, review.id),
          eq(reviewImportBatches.tenantId, review.tenantId),
          eq(reviewImportBatches.status, "draft"),
        ),
      ),
    db
      .select({ id: reviewScreeningEscalations.id })
      .from(reviewScreeningEscalations)
      .where(
        and(
          eq(reviewScreeningEscalations.reviewId, review.id),
          eq(reviewScreeningEscalations.tenantId, review.tenantId),
          eq(reviewScreeningEscalations.status, "open"),
        ),
      ),
    db
      .select({ id: reviewDirections.id })
      .from(reviewDirections)
      .where(and(eq(reviewDirections.reviewId, review.id), eq(reviewDirections.tenantId, review.tenantId))),
    db
      .select({ id: reviewQuestions.id, code: reviewQuestions.code, evidencePlan: reviewQuestions.evidencePlan })
      .from(reviewQuestions)
      .where(eq(reviewQuestions.reviewId, review.id)),
    db
      .select({ kind: reviewCriteria.kind })
      .from(reviewCriteria)
      .where(eq(reviewCriteria.reviewId, review.id)),
    db
      .select({ id: reviewObjectives.id })
      .from(reviewObjectives)
      .where(eq(reviewObjectives.reviewId, review.id)),
    db
      .select({ id: reviewExtractionFields.id })
      .from(reviewExtractionFields)
      .where(and(eq(reviewExtractionFields.reviewId, review.id), eq(reviewExtractionFields.tenantId, review.tenantId))),
    db
      .select({ id: reviewSearches.id })
      .from(reviewSearches)
      .where(and(eq(reviewSearches.reviewId, review.id), eq(reviewSearches.tenantId, review.tenantId))),
    db
      .select({ status: reviewExtractionValues.status, verificationStatus: reviewExtractionValues.verificationStatus })
      .from(reviewExtractionValues)
      .where(and(eq(reviewExtractionValues.reviewId, review.id), eq(reviewExtractionValues.tenantId, review.tenantId))),
    db
      .select({ id: reviewFindings.id })
      .from(reviewFindings)
      .where(
        and(
          eq(reviewFindings.reviewId, review.id),
          eq(reviewFindings.tenantId, review.tenantId),
          eq(reviewFindings.impactStatus, "needs_review"),
        ),
      ),
    db
      .select({ id: reviewAnswers.id })
      .from(reviewAnswers)
      .where(and(eq(reviewAnswers.reviewId, review.id), eq(reviewAnswers.impactStatus, "needs_review"))),
    db
      .select({ id: reviewEvidencePackages.id })
      .from(reviewEvidencePackages)
      .where(and(eq(reviewEvidencePackages.reviewId, review.id), eq(reviewEvidencePackages.tenantId, review.tenantId))),
    review.submissionId
      ? db
          .select({ id: submissions.id, title: submissions.title, status: submissions.status })
          .from(submissions)
          .where(and(eq(submissions.id, review.submissionId), eq(submissions.tenantId, review.tenantId)))
      : Promise.resolve([]),
    review.submissionId
      ? db
          .select({ round: reviewDecisions.round, decision: reviewDecisions.decision })
          .from(reviewDecisions)
          .where(eq(reviewDecisions.submissionId, review.submissionId))
          .orderBy(desc(reviewDecisions.round))
          .limit(1)
      : Promise.resolve([]),
  ]);
  const unresolvedImpactCount = flaggedFindings.length + flaggedAnswers.length;
  const pendingVerificationCount =
    review.extractionVerificationMode === "second_reviewer"
      ? extValues.filter((v) => v.status !== "empty" && v.verificationStatus !== "verified").length
      : 0;
  const activeImport = draftImports.find((d) => d.status !== "applied");
  const unverifiedCriticalImportCount = draftImports
    .filter((d) => d.status !== "applied")
    .reduce((sum, d) => sum + summarizeProtocolImport(d.items).criticalPending, 0);
  const readiness = evaluateProtocolReadiness({
    topic: review.topic,
    objective: review.objective,
    objectivesCount: objectives.length,
    questions: rqs,
    inclusionCount: criteria.filter((c) => c.kind === "inclusion").length,
    exclusionCount: criteria.filter((c) => c.kind === "exclusion").length,
    searchStrategyNotes: review.searchStrategyNotes,
    plannedDatabases: review.plannedDatabases,
    screeningMode: review.screeningMode,
    qualityPlan: review.qualityPlan,
    qualityJustification: review.qualityJustification,
    synthesisPlan: review.synthesisPlan,
    synthesisRationale: review.synthesisRationale,
    extractionFieldsCount: extFields.length,
    searchesCount: searches.length,
    topicApprovedAt: review.topicApprovedAt,
    registryName: review.registryName,
    registryId: review.registryId,
    registryUrl: review.registryUrl,
    unverifiedCriticalImportCount,
  });
  const byStudy = new Map<string, typeof decisions>();
  for (const vote of decisions) {
    const rows = byStudy.get(vote.studyId) ?? [];
    rows.push(vote);
    byStudy.set(vote.studyId, rows);
  }
  let conflicts = 0,
    done = 0,
    assigned = 0,
    pending = 0;
  let mine = "",
    next = "";
  for (const paper of papers) {
    if (paper.decision !== "pending" || (paper.stage === "full_text" && paper.retrieval === "not_retrieved")) {
      done++;
      continue;
    }
    const rows = byStudy.get(paper.id)?.filter((v) => v.stage === paper.stage) ?? [];
    if (review.screeningMode === "dual_blind" && screeningConflict(rows, paper.stage)) {
      conflicts++;
      continue;
    }
    if (rows.some((v) => v.reviewerId === userId)) continue;
    const url = "/screening?view=" + (paper.stage === "title_abstract" ? "ta" : "ft") + "&unvoted=1";
    pending++;
    next ||= url;
    if (paper.assigned === userId) {
      mine ||= url + "&assigned=1";
      assigned++;
    }
  }
  const locked = !!review.protocolLockedAt;
  const priority = !canContribute
    ? ["Browse review progress", "/screening?view=prisma"]
    : locked && conflicts && canManage
      ? ["Resolve screening conflicts", "/screening?view=conflicts"]
      : locked && mine
        ? ["Screen assigned papers", mine]
        : null;
  const guided =
    !locked && activeImport
      ? ["Verify imported protocol", "/protocol/import"]
      : !locked && review.startingPoint === "idea" && !questions && directions.length <= 1
        ? ["Explore literature & directions", "/explore"]
        : !locked && !questions
          ? ["Define research questions", "#questions"]
          : !locked && !readiness.canLock
            ? ["Complete protocol readiness", "/protocol?view=readiness"]
            : !locked
              ? ["Review and lock protocol", "/protocol"]
              : !papers.length
                ? ["Log a formal search", "/searches"]
                : pending
                  ? ["Continue screening", next]
                  : conflicts
                    ? ["Review disagreements", "/screening?view=conflicts"]
                    : done < papers.length
                      ? ["Check pending votes", "/screening"]
                      : unresolvedImpactCount > 0
                        ? ["Review synthesis impact", "/synthesis?view=answers#impact-review"]
                        : papers.some((p) => p.decision === "included")
                          ? ["Review included studies", "/studies?pool=included"]
                          : ["Check screening outcomes", "/screening?view=decided"];
  const missingFullTextCount = papers.filter(
    (p) => p.decision === "pending" && p.stage === "full_text" && p.retrieval !== "not_retrieved" && !p.pdfFileName,
  ).length;
  return (
    <NextStep
      priority={priority}
      guided={guided}
      total={papers.length}
      done={done}
      conflicts={conflicts}
      assigned={assigned}
      draftImportBatches={draftSearchBatches.length}
      openEscalations={openEscalations.length}
      missingFullText={missingFullTextCount}
      unresolvedImpactCount={unresolvedImpactCount}
      pendingVerificationCount={pendingVerificationCount}
      evidencePackagesCount={evidencePackages.length}
      linkedSubmission={
        linkedSubmissionRows[0]
          ? {
              ...linkedSubmissionRows[0],
              latestDecision: latestDecisionRows[0] ?? null,
            }
          : null
      }
    />
  );
}
