// =============================================================
// SHARED SERVER FINAL-EXPORT READINESS EVALUATOR (Release 7)
// Single source of truth used by /reporting, /manuscript,
// createEvidencePackage, and direct GET /export?purpose=final.
// =============================================================

import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  reviewAnswers,
  reviewCriteria,
  reviewExtractionFields,
  reviewFindings,
  reviewObjectives,
  reviewProtocolChanges,
  reviewProtocolImports,
  reviewQuestions,
  reviewScreeningEscalations,
  reviewScreeningVotes,
  reviewSearches,
  reviewStudies,
  type LiteratureReview,
} from "@/db/schema";
import { computePrismaCounts, screeningConflict } from "@/lib/prisma";
import { summarizeProtocolImport } from "@/lib/protocol-import";
import { evaluateProtocolReadiness } from "@/lib/protocol-readiness";
import { evaluateComprehensiveFinalExportReadiness, reconcilePrismaCounts } from "@/lib/reporting";

export async function loadReviewFinalExportReadiness(tenantId: string, review: LiteratureReview) {
  const [
    objectives,
    questions,
    criteria,
    protocolImports,
    extFields,
    searches,
    protocolChanges,
    studies,
    votes,
    openEscalations,
    findings,
    answers,
  ] = await Promise.all([
    db.select({ id: reviewObjectives.id }).from(reviewObjectives).where(eq(reviewObjectives.reviewId, review.id)),
    db
      .select({ id: reviewQuestions.id, code: reviewQuestions.code, evidencePlan: reviewQuestions.evidencePlan })
      .from(reviewQuestions)
      .where(eq(reviewQuestions.reviewId, review.id)),
    db
      .select({
        id: reviewCriteria.id,
        kind: reviewCriteria.kind,
        code: reviewCriteria.code,
        description: reviewCriteria.description,
      })
      .from(reviewCriteria)
      .where(eq(reviewCriteria.reviewId, review.id)),
    db
      .select({ status: reviewProtocolImports.status, items: reviewProtocolImports.items })
      .from(reviewProtocolImports)
      .where(and(eq(reviewProtocolImports.tenantId, tenantId), eq(reviewProtocolImports.reviewId, review.id))),
    db
      .select({ id: reviewExtractionFields.id })
      .from(reviewExtractionFields)
      .where(and(eq(reviewExtractionFields.tenantId, tenantId), eq(reviewExtractionFields.reviewId, review.id))),
    db
      .select({
        phase: reviewSearches.phase,
        sourceType: reviewSearches.sourceType,
        automationRemoved: reviewSearches.automationRemoved,
        otherRemoved: reviewSearches.otherRemoved,
        recordsRetrieved: reviewSearches.recordsRetrieved,
        duplicatesRemoved: reviewSearches.duplicatesRemoved,
      })
      .from(reviewSearches)
      .where(and(eq(reviewSearches.tenantId, tenantId), eq(reviewSearches.reviewId, review.id))),
    db
      .select({ id: reviewProtocolChanges.id })
      .from(reviewProtocolChanges)
      .where(eq(reviewProtocolChanges.reviewId, review.id)),
    db
      .select({
        id: reviewStudies.id,
        reportGroup: reviewStudies.reportGroup,
        pool: reviewStudies.pool,
        discoveryMethod: reviewStudies.discoveryMethod,
        screeningStage: reviewStudies.screeningStage,
        finalDecision: reviewStudies.finalDecision,
        fullTextStatus: reviewStudies.fullTextStatus,
        exclusionCriterionId: reviewStudies.exclusionCriterionId,
        exclusionReason: reviewStudies.exclusionReason,
      })
      .from(reviewStudies)
      .where(and(eq(reviewStudies.tenantId, tenantId), eq(reviewStudies.reviewId, review.id))),
    db
      .select({
        studyId: reviewScreeningVotes.studyId,
        reviewerId: reviewScreeningVotes.reviewerId,
        stage: reviewScreeningVotes.stage,
        vote: reviewScreeningVotes.vote,
        criterionId: reviewScreeningVotes.criterionId,
        reason: reviewScreeningVotes.reason,
      })
      .from(reviewScreeningVotes)
      .where(and(eq(reviewScreeningVotes.tenantId, tenantId), eq(reviewScreeningVotes.reviewId, review.id))),
    db
      .select({ id: reviewScreeningEscalations.id })
      .from(reviewScreeningEscalations)
      .where(
        and(
          eq(reviewScreeningEscalations.tenantId, tenantId),
          eq(reviewScreeningEscalations.reviewId, review.id),
          eq(reviewScreeningEscalations.status, "open"),
        ),
      ),
    db
      .select({ id: reviewFindings.id, impactStatus: reviewFindings.impactStatus })
      .from(reviewFindings)
      .where(and(eq(reviewFindings.tenantId, tenantId), eq(reviewFindings.reviewId, review.id))),
    db
      .select({ id: reviewAnswers.id, impactStatus: reviewAnswers.impactStatus })
      .from(reviewAnswers)
      .where(eq(reviewAnswers.reviewId, review.id)),
  ]);

  const unverifiedCriticalImportCount = protocolImports
    .filter((d) => d.status !== "applied")
    .reduce((sum, d) => sum + summarizeProtocolImport(d.items).criticalPending, 0);

  const protocolReadiness = evaluateProtocolReadiness({
    topic: review.topic,
    objective: review.objective,
    objectivesCount: objectives.length,
    questions,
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

  const criteriaById = new Map(criteria.map((c) => [c.id, { code: c.code, description: c.description }]));
  const prismaCounts = computePrismaCounts(searches, studies, criteriaById);
  const formalSearches = searches.filter((s) => s.phase === "formal");
  const prismaReconciliation = reconcilePrismaCounts(prismaCounts, formalSearches);

  // Count dual-blind conflicts on still-pending formal studies
  const votesByStudy = new Map<string, typeof votes>();
  for (const v of votes) {
    const arr = votesByStudy.get(v.studyId) ?? [];
    arr.push(v);
    votesByStudy.set(v.studyId, arr);
  }
  let screeningConflictCount = 0;
  if (review.screeningMode === "dual_blind") {
    for (const s of studies) {
      if (s.pool !== "formal" || s.finalDecision !== "pending") continue;
      if (s.screeningStage === "full_text" && s.fullTextStatus === "not_retrieved") continue;
      const stageVotes = (votesByStudy.get(s.id) ?? []).filter((v) => v.stage === s.screeningStage);
      if (screeningConflict(stageVotes, s.screeningStage)) {
        screeningConflictCount += 1;
      }
    }
  }

  const unresolvedImpactFindings = findings.filter((f) => f.impactStatus === "needs_review").length;
  const unresolvedImpactAnswers = answers.filter((a) => a.impactStatus === "needs_review").length;
  const pendingScreeningCount = prismaCounts.pendingTACount + prismaCounts.pendingFTCount;

  const readiness = evaluateComprehensiveFinalExportReadiness({
    protocolLockedAt: review.protocolLockedAt,
    protocolMissingRequiredLabels: protocolReadiness.missingRequired.map((c) => c.label),
    pendingScreeningCount,
    screeningConflictCount,
    openEscalationsCount: openEscalations.length,
    unresolvedImpactFindings,
    unresolvedImpactAnswers,
  });

  return {
    readiness,
    protocolReadiness,
    protocolAmendmentsCount: protocolChanges.length,
    prismaCounts,
    prismaReconciliation,
    counts: {
      totalStudies: studies.length,
      formalStudies: studies.filter((s) => s.pool === "formal").length,
      includedStudies: studies.filter((s) => s.pool === "formal" && s.finalDecision === "included").length,
      excludedTA: prismaCounts.dbExcludedTA + prismaCounts.otherExcludedTA,
      excludedFT: prismaCounts.dbExcludedFT + prismaCounts.otherExcludedFT,
      findings: findings.length,
      answers: answers.length,
      questions: questions.length,
      inclusionCriteria: criteria.filter((c) => c.kind === "inclusion").length,
      exclusionCriteria: criteria.filter((c) => c.kind === "exclusion").length,
      formalSearches: formalSearches.length,
      extractionFields: extFields.length,
      pendingScreeningCount,
      screeningConflictCount,
      openEscalationsCount: openEscalations.length,
      unresolvedImpactFindings,
      unresolvedImpactAnswers,
    },
  };
}
