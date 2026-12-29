// =============================================================
// EXTRACTION VERIFICATION, STUDY DESIGNS & IMPACT HELPERS
// Pure, browser-safe module (NO "server-only", next/*, or react).
// Shared by Client Components, Server Actions, API routes, and
// Node unit tests.
// =============================================================

export type StudyDesignType =
  | "experimental_flight"
  | "simulation"
  | "hardware_benchmark"
  | "comparative_empirical"
  | "case_study"
  | "theoretical_method"
  | "mixed_methods"
  | "other";

export type ExtractionVerificationStatus = "unverified" | "verified" | "needs_revision";
export type ExtractionReconciliationDisposition = "agreed" | "reconciled" | "kept_both_conditions";
export type ImpactReviewStatus = "current" | "needs_review";
export type FindingSourceStance = "supporting" | "contradictory" | "contextual";

export const STUDY_DESIGN_LABELS: Record<StudyDesignType, string> = {
  experimental_flight: "Experimental / field / flight",
  simulation: "Simulation",
  hardware_benchmark: "Hardware / embedded benchmark",
  comparative_empirical: "Comparative empirical / dataset",
  case_study: "Case study",
  theoretical_method: "Theoretical / analytical",
  mixed_methods: "Mixed methods",
  other: "Other",
};

export const EXTRACTION_VERIFICATION_STATUS_LABELS: Record<ExtractionVerificationStatus, string> = {
  unverified: "Awaiting verification",
  verified: "Verified",
  needs_revision: "Needs revision",
};

export const FINDING_SOURCE_STANCE_LABELS: Record<FindingSourceStance, string> = {
  supporting: "Supporting",
  contradictory: "Contradictory",
  contextual: "Contextual",
};

function normText(v: string | null | undefined): string {
  return (v ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export type DualObservationLike = {
  value: string;
  unit?: string | null;
  conditionNote?: string | null;
};

export type DualObservationComparison = {
  kind: "agreed" | "distinct_conditions" | "discrepancy";
  reason: string;
};

/**
 * Compares two independent extraction observations for the same (study, field).
 * Checks experimental/test conditions BEFORE treating differing values as a conflict
 * so measurements from different experiments can be kept separately.
 */
export function compareDualExtractionObservations(
  a: DualObservationLike,
  b: DualObservationLike,
): DualObservationComparison {
  const condA = normText(a.conditionNote);
  const condB = normText(b.conditionNote);

  if (condA && condB && condA !== condB) {
    return {
      kind: "distinct_conditions",
      reason: "Experimental conditions differ — keep both measurements separately or reconcile.",
    };
  }

  const valA = normText(a.value);
  const valB = normText(b.value);
  const unitA = normText(a.unit);
  const unitB = normText(b.unit);

  if (valA === valB && unitA === unitB) {
    return {
      kind: "agreed",
      reason: "Both reviewers recorded matching values and units.",
    };
  }

  return {
    kind: "discrepancy",
    reason: "Values or units differ under matching or unspecified conditions.",
  };
}

/**
 * Returns true if a quality criterion applies to a study with the given design.
 * Empty applicableDesigns means the criterion is shared across all study designs.
 */
export function isQualityCriterionApplicable(
  applicableDesigns: readonly string[] | null | undefined,
  studyDesign: string | null | undefined,
): boolean {
  if (!applicableDesigns || applicableDesigns.length === 0) return true;
  if (!studyDesign) return false;
  return applicableDesigns.includes(studyDesign);
}

export type StudyVerificationSummary = {
  nonEmptyCount: number;
  pilotCount: number;
  verifiedCount: number;
  needsRevisionCount: number;
  unverifiedCount: number;
  dualAwaitingSecondCount: number;
  dualDiscrepancyCount: number;
  dualDistinctConditionsCount: number;
  dualAgreedCount: number;
  outstandingCount: number;
};

export function summarizeStudyExtractionVerification(
  mode: "single" | "second_reviewer" | "dual_independent",
  values: readonly {
    status: string;
    isPilot?: boolean | null;
    verificationStatus?: string | null;
  }[],
  observations: readonly {
    fieldId?: string | null;
    value: string;
    unit?: string | null;
    conditionNote?: string | null;
    reconciledAt?: Date | string | number | null;
  }[],
): StudyVerificationSummary {
  let nonEmptyCount = 0;
  let pilotCount = 0;
  let verifiedCount = 0;
  let needsRevisionCount = 0;
  let unverifiedCount = 0;

  for (const v of values) {
    if (v.status === "empty") continue;
    nonEmptyCount += 1;
    if (v.isPilot) pilotCount += 1;
    const vs = v.verificationStatus ?? "unverified";
    if (vs === "verified") verifiedCount += 1;
    else if (vs === "needs_revision") needsRevisionCount += 1;
    else unverifiedCount += 1;
  }

  // Group extraction observations (those with fieldId) by fieldId
  const obsByField = new Map<string, (typeof observations)[number][]>();
  for (const o of observations) {
    if (!o.fieldId) continue;
    const list = obsByField.get(o.fieldId) ?? [];
    list.push(o);
    obsByField.set(o.fieldId, list);
  }

  let dualAwaitingSecondCount = 0;
  let dualDiscrepancyCount = 0;
  let dualDistinctConditionsCount = 0;
  let dualAgreedCount = 0;

  for (const list of obsByField.values()) {
    // Only count unreconciled pairs toward outstanding dual verification checks
    const allReconciled = list.length >= 2 && list.every((o) => Boolean(o.reconciledAt));
    if (allReconciled) continue;
    if (list.length < 2) {
      dualAwaitingSecondCount += 1;
    } else {
      const cmp = compareDualExtractionObservations(list[0], list[1]);
      if (cmp.kind === "agreed") dualAgreedCount += 1;
      else if (cmp.kind === "distinct_conditions") dualDistinctConditionsCount += 1;
      else dualDiscrepancyCount += 1;
    }
  }

  const outstandingCount =
    mode === "single"
      ? 0
      : mode === "second_reviewer"
        ? unverifiedCount + needsRevisionCount
        : dualAwaitingSecondCount + dualDiscrepancyCount;

  return {
    nonEmptyCount,
    pilotCount,
    verifiedCount,
    needsRevisionCount,
    unverifiedCount,
    dualAwaitingSecondCount,
    dualDiscrepancyCount,
    dualDistinctConditionsCount,
    dualAgreedCount,
    outstandingCount,
  };
}

export type MaterialExtractionShape = {
  status: string;
  value?: string | null;
  unit?: string | null;
  conditionNote?: string | null;
  sourceLocation?: string | null;
  pdfVersionId?: string | null;
};

/**
 * Checks whether any material extraction field changed between prior and next rows.
 * Ignores pure isPilot graduation so graduating pilot data never triggers false impact flags.
 */
export function hasExtractionValueChanged(prior: MaterialExtractionShape, next: MaterialExtractionShape): boolean {
  return (
    prior.status !== next.status ||
    (prior.value ?? null) !== (next.value ?? null) ||
    (prior.unit ?? null) !== (next.unit ?? null) ||
    (prior.conditionNote ?? null) !== (next.conditionNote ?? null) ||
    (prior.sourceLocation ?? null) !== (next.sourceLocation ?? null) ||
    (prior.pdfVersionId ?? null) !== (next.pdfVersionId ?? null)
  );
}

export type FinalExportBlocker = {
  code: "impact_findings" | "impact_answers";
  count: number;
  message: string;
  href: string;
};

export function evaluateFinalExportReadiness({
  unresolvedImpactFindings,
  unresolvedImpactAnswers,
}: {
  unresolvedImpactFindings: number;
  unresolvedImpactAnswers: number;
}): { canExportFinal: boolean; blockers: FinalExportBlocker[] } {
  const blockers: FinalExportBlocker[] = [];
  if (unresolvedImpactFindings > 0) {
    blockers.push({
      code: "impact_findings",
      count: unresolvedImpactFindings,
      message: `${unresolvedImpactFindings} structured finding${unresolvedImpactFindings === 1 ? "" : "s"} require${unresolvedImpactFindings === 1 ? "s" : ""} impact review after upstream changes.`,
      href: "/synthesis?view=answers#impact-review",
    });
  }
  if (unresolvedImpactAnswers > 0) {
    blockers.push({
      code: "impact_answers",
      count: unresolvedImpactAnswers,
      message: `${unresolvedImpactAnswers} overall RQ answer${unresolvedImpactAnswers === 1 ? "" : "s"} require${unresolvedImpactAnswers === 1 ? "s" : ""} impact review after upstream changes.`,
      href: "/synthesis?view=answers#impact-review",
    });
  }
  return {
    canExportFinal: blockers.length === 0,
    blockers,
  };
}
