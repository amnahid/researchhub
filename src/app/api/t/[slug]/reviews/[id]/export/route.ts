// =============================================================
// GET /api/t/[slug]/reviews/[id]/export?format=...
//   • prisma-svg:           standalone PRISMA 2020 two-arm SVG flow diagram
//   • bib / ris:            export review studies (?pool=included|formal|exploratory|all)
//   • csv-inventory:        Sheet 1 — Paper Inventory (formula-safe CSV)
//   • csv-extraction:       Sheet 2 — Technical Data Extraction (?starter=1 optional)
//   • csv-gaps:             Sheet 3 — Research Gap Analysis
//   • csv-existing-reviews: Review-of-Reviews comparison matrix + Proposed Review row
// Strictly tenant- and group-permission-checked + rate-limited.
// =============================================================

import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  libraryReferences,
  reviewCriteria,
  reviewExistingReviews,
  reviewExtractionFields,
  reviewExtractionValues,
  reviewQuestions,
  reviewSearches,
  reviewStudies,
} from "@/db/schema";
import { toBibtexFile } from "@/lib/bibtex";
import { toCsv } from "@/lib/csv";
import {
  DEFAULT_EXISTING_REVIEW_DIMENSIONS,
  DISCOVERY_METHOD_LABELS,
  EXISTING_REVIEW_TYPE_LABELS,
  OVERLAP_DECISION_META,
  READING_STATUS_LABELS,
  RELEVANCE_LABELS,
  formatExtractionCell,
} from "@/lib/extraction-templates";
import { computePrismaCounts, renderPrismaSvg } from "@/lib/prisma";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { getTenantReviewAccess } from "@/lib/reviews";
import { toRisFile } from "@/lib/ris";
import { logSecurityEvent } from "@/lib/security-log";
import { getTenantApiAccess } from "@/lib/tenant";

export async function GET(
  req: Request,
  routeCtx: RouteContext<"/api/t/[slug]/reviews/[id]/export">,
) {
  const { slug, id } = await routeCtx.params;
  const apiAccess = await getTenantApiAccess(slug);
  if (!apiAccess.ok) return apiAccess.response;
  const { ctx } = apiAccess;

  const access = await getTenantReviewAccess(ctx, id);
  if (!access) return Response.json({ error: "Not found" }, { status: 404 });
  if (!access.canView) {
    await logSecurityEvent({
      tenantId: ctx.tenant.id,
      type: "permission_denied",
      userId: ctx.user.id,
      email: ctx.user.email,
      detail: `export review ${id}`,
    });
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const limit = await rateLimit("reviewExport", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return tooManyRequests(limit);

  const params = new URL(req.url).searchParams;
  const format = params.get("format") ?? "prisma-svg";
  const poolParam = params.get("pool") ?? "included";

  const headers = (contentType: string, filename: string) => ({
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });

  if (format === "prisma-svg") {
    const [searches, studies, criteria] = await Promise.all([
      db
        .select({
          phase: reviewSearches.phase,
          recordsRetrieved: reviewSearches.recordsRetrieved,
          duplicatesRemoved: reviewSearches.duplicatesRemoved,
        })
        .from(reviewSearches)
        .where(and(eq(reviewSearches.tenantId, ctx.tenant.id), eq(reviewSearches.reviewId, access.review.id))),
      db
        .select({
          pool: reviewStudies.pool,
          discoveryMethod: reviewStudies.discoveryMethod,
          screeningStage: reviewStudies.screeningStage,
          finalDecision: reviewStudies.finalDecision,
          fullTextStatus: reviewStudies.fullTextStatus,
          exclusionCriterionId: reviewStudies.exclusionCriterionId,
          exclusionReason: reviewStudies.exclusionReason,
        })
        .from(reviewStudies)
        .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, access.review.id))),
      db
        .select({ id: reviewCriteria.id, code: reviewCriteria.code, description: reviewCriteria.description })
        .from(reviewCriteria)
        .where(eq(reviewCriteria.reviewId, access.review.id)),
    ]);

    const criteriaById = new Map(criteria.map((c) => [c.id, { code: c.code, description: c.description }]));
    const counts = computePrismaCounts(searches, studies, criteriaById);
    return new Response(renderPrismaSvg(counts), {
      headers: headers("image/svg+xml; charset=utf-8", "prisma-2020.svg"),
    });
  }

  if (format === "csv-inventory" || format === "csv-extraction" || format === "csv-gaps") {
    const csvPool = params.get("pool") ?? "all";
    const starterOnly = params.get("starter") === "1";

    const [studies, criteria, rqs] = await Promise.all([
      db
        .select({
          id: reviewStudies.id,
          paperCode: reviewStudies.paperCode,
          pool: reviewStudies.pool,
          discoveryMethod: reviewStudies.discoveryMethod,
          seededFromStudyId: reviewStudies.seededFromStudyId,
          isReview: reviewStudies.isReview,
          isFoundational: reviewStudies.isFoundational,
          isPrimary: reviewStudies.isPrimary,
          readingStatus: reviewStudies.readingStatus,
          finalDecision: reviewStudies.finalDecision,
          exclusionCriterionId: reviewStudies.exclusionCriterionId,
          exclusionReason: reviewStudies.exclusionReason,
          rqIds: reviewStudies.rqIds,
          passCompleted: reviewStudies.passCompleted,
          relevance: reviewStudies.relevance,
          relevanceReason: reviewStudies.relevanceReason,
          authorsLimitations: reviewStudies.authorsLimitations,
          futureWork: reviewStudies.futureWork,
          criticalObservation: reviewStudies.criticalObservation,
          debateEvidence: reviewStudies.debateEvidence,
          potentialGap: reviewStudies.potentialGap,
          supportingPapersNote: reviewStudies.supportingPapersNote,
          title: libraryReferences.title,
          authors: libraryReferences.authors,
          year: libraryReferences.year,
          venue: libraryReferences.venue,
          doi: libraryReferences.doi,
          url: libraryReferences.url,
        })
        .from(reviewStudies)
        .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
        .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, access.review.id)))
        .orderBy(asc(reviewStudies.paperCode)),
      db
        .select({ id: reviewCriteria.id, code: reviewCriteria.code, description: reviewCriteria.description })
        .from(reviewCriteria)
        .where(eq(reviewCriteria.reviewId, access.review.id)),
      db
        .select({ id: reviewQuestions.id, code: reviewQuestions.code })
        .from(reviewQuestions)
        .where(eq(reviewQuestions.reviewId, access.review.id)),
    ]);

    const filteredStudies = studies.filter((r) => {
      if (csvPool === "included") return r.pool === "formal" && r.finalDecision === "included";
      if (csvPool === "formal") return r.pool === "formal";
      if (csvPool === "exploratory") return r.pool === "exploratory";
      return true;
    });

    if (format === "csv-inventory") {
      const codeById = new Map(studies.map((s) => [s.id, s.paperCode]));
      const ecById = new Map(criteria.map((c) => [c.id, `${c.code}: ${c.description}`]));
      const rqById = new Map(rqs.map((q) => [q.id, q.code]));
      const header = [
        "Paper ID",
        "Title",
        "Authors",
        "Year",
        "Venue",
        "DOI / URL",
        "Paper Types",
        "Pool",
        "Discovery Method",
        "Seeded From",
        "Reading Status",
        "Pass Completed",
        "Screening Decision",
        "Exclusion Reason",
        "RQs",
      ];
      const csvRows = filteredStudies.map((s) => {
        const types = [
          s.isPrimary ? "Primary" : null,
          s.isReview ? "Review" : null,
          s.isFoundational ? "Foundational" : null,
        ].filter(Boolean);
        const exclusion = [
          s.exclusionCriterionId ? ecById.get(s.exclusionCriterionId) : null,
          s.exclusionReason,
        ]
          .filter(Boolean)
          .join(" — ");
        return [
          s.paperCode,
          s.title,
          s.authors ?? "",
          s.year ?? "",
          s.venue ?? "",
          s.doi ? `https://doi.org/${s.doi}` : (s.url ?? ""),
          types.join("; "),
          s.pool,
          DISCOVERY_METHOD_LABELS[s.discoveryMethod] ?? s.discoveryMethod,
          s.seededFromStudyId ? (codeById.get(s.seededFromStudyId) ?? "") : "",
          READING_STATUS_LABELS[s.readingStatus] ?? s.readingStatus,
          `${s.passCompleted}/4`,
          s.finalDecision,
          exclusion,
          s.rqIds.map((qid) => rqById.get(qid)).filter(Boolean).join("; "),
        ];
      });
      return new Response(toCsv(header, csvRows), {
        headers: headers("text/csv; charset=utf-8", "review-sheet1-inventory.csv"),
      });
    }

    if (format === "csv-extraction") {
      const [fields, values] = await Promise.all([
        db
          .select()
          .from(reviewExtractionFields)
          .where(
            and(
              eq(reviewExtractionFields.tenantId, ctx.tenant.id),
              eq(reviewExtractionFields.reviewId, access.review.id),
            ),
          )
          .orderBy(asc(reviewExtractionFields.position)),
        db
          .select()
          .from(reviewExtractionValues)
          .where(
            and(
              eq(reviewExtractionValues.tenantId, ctx.tenant.id),
              eq(reviewExtractionValues.reviewId, access.review.id),
            ),
          ),
      ]);
      const visibleFields = starterOnly ? fields.filter((f) => f.isStarter) : fields;
      const valMap = new Map(values.map((v) => [`${v.studyId}:${v.fieldId}`, v]));
      const header = ["Paper ID", "Title", "Year", ...visibleFields.map((f) => f.label)];
      const csvRows = filteredStudies.map((s) => [
        s.paperCode,
        s.title,
        s.year ?? "",
        ...visibleFields.map((f) => formatExtractionCell(valMap.get(`${s.id}:${f.id}`))),
      ]);
      return new Response(toCsv(header, csvRows), {
        headers: headers("text/csv; charset=utf-8", "review-sheet2-extraction.csv"),
      });
    }

    // csv-gaps
    const header = [
      "Paper ID",
      "Title",
      "Year",
      "Authors' Limitations",
      "Future Work",
      "Critical Observation",
      "Debate Evidence",
      "Potential Research Gap",
      "Supporting Papers",
      "Relevance",
      "Relevance Reason",
    ];
    const csvRows = filteredStudies.map((s) => [
      s.paperCode,
      s.title,
      s.year ?? "",
      s.authorsLimitations ?? "",
      s.futureWork ?? "",
      s.criticalObservation ?? "",
      s.debateEvidence ?? "",
      s.potentialGap ?? "",
      s.supportingPapersNote ?? "",
      s.relevance ? RELEVANCE_LABELS[s.relevance] : "",
      s.relevanceReason ?? "",
    ]);
    return new Response(toCsv(header, csvRows), {
      headers: headers("text/csv; charset=utf-8", "review-sheet3-gaps.csv"),
    });
  }

  if (format === "csv-existing-reviews") {
    const existingRows = await db
      .select()
      .from(reviewExistingReviews)
      .where(
        and(
          eq(reviewExistingReviews.tenantId, ctx.tenant.id),
          eq(reviewExistingReviews.reviewId, access.review.id),
        ),
      )
      .orderBy(asc(reviewExistingReviews.createdAt));
    const dimensions =
      access.review.existingReviewDimensions.length > 0
        ? access.review.existingReviewDimensions
        : DEFAULT_EXISTING_REVIEW_DIMENSIONS;

    const header = [
      "Existing Review",
      "Authors & Year",
      "Type",
      "Pub. Year",
      "Literature Coverage",
      ...dimensions,
      "Databases Searched",
      "Criteria Summary",
      "Limitations",
      "Overlap Decision",
    ];
    const csvRows = existingRows.map((er) => [
      er.title,
      er.authorsYear,
      EXISTING_REVIEW_TYPE_LABELS[er.reviewType] ?? er.reviewType,
      er.publicationYear ?? "",
      [er.coverageStartYear, er.coverageEndYear].filter(Boolean).join("–"),
      ...dimensions.map((d) => er.matrixCells?.[d] ?? ""),
      er.databasesSearched ?? "",
      er.criteriaSummary ?? "",
      er.limitations ?? "",
      OVERLAP_DECISION_META[er.overlapDecision]?.label ?? er.overlapDecision,
    ]);
    csvRows.push([
      `Proposed Review: ${access.review.title}`,
      "This review",
      "Systematic review",
      "",
      access.review.proposedCoverageNote || "To be defined",
      ...dimensions.map((d) => access.review.proposedDimensionCells?.[d] ?? "Yes"),
      access.review.searchStrategyNotes ?? "",
      "",
      "",
      "Proposed scope",
    ]);
    return new Response(toCsv(header, csvRows), {
      headers: headers("text/csv; charset=utf-8", "review-existing-reviews-matrix.csv"),
    });
  }

  if (format !== "bib" && format !== "ris") {
    return Response.json(
      {
        error:
          "Unsupported format. Use prisma-svg, bib, ris, csv-inventory, csv-extraction, csv-gaps, or csv-existing-reviews.",
      },
      { status: 400 },
    );
  }

  const rows = await db
    .select({
      pool: reviewStudies.pool,
      finalDecision: reviewStudies.finalDecision,
      abstract: reviewStudies.abstract,
      citationKey: libraryReferences.citationKey,
      entryType: libraryReferences.entryType,
      title: libraryReferences.title,
      authors: libraryReferences.authors,
      year: libraryReferences.year,
      venue: libraryReferences.venue,
      volume: libraryReferences.volume,
      pages: libraryReferences.pages,
      doi: libraryReferences.doi,
      url: libraryReferences.url,
    })
    .from(reviewStudies)
    .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
    .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, access.review.id)))
    .orderBy(asc(reviewStudies.paperCode));

  const filtered = rows.filter((r) => {
    if (poolParam === "all") return true;
    if (poolParam === "formal") return r.pool === "formal";
    if (poolParam === "exploratory") return r.pool === "exploratory";
    return r.pool === "formal" && r.finalDecision === "included";
  });

  if (format === "bib") {
    return new Response(toBibtexFile(filtered), {
      headers: headers("application/x-bibtex; charset=utf-8", "review-studies.bib"),
    });
  }
  return new Response(toRisFile(filtered), {
    headers: headers("application/x-research-info-systems; charset=utf-8", "review-studies.ris"),
  });
}
