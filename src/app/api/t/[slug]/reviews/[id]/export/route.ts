// =============================================================
// GET /api/t/[slug]/reviews/[id]/export?format=...
//   • prisma-svg:           standalone PRISMA 2020 two-arm SVG flow diagram
//   • bib / ris:            export review studies (?pool=included|formal|exploratory|all)
//   • csv-inventory:        Sheet 1 — Paper Inventory (formula-safe CSV)
//   • csv-extraction:       Sheet 2 — Technical Data Extraction (?starter=1 optional)
//   • csv-gaps:             Sheet 3 — Research Gap Analysis
//   • csv-existing-reviews: Review-of-Reviews comparison matrix + Proposed Review row
//   • quality-svg:          stacked bar chart of quality appraisal judgments
//   • synthesis-svg:        two-panel SVG (studies by year & taxonomy)
//   • markdown / latex:     structured §27 manuscript outline exports
//   • vosviewer-csv:        Scopus-compatible VOSviewer CSV export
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
  reviewGapLinks,
  reviewGaps,
  reviewQualityAssessments,
  reviewQualityCriteria,
  reviewQuestions,
  reviewSearches,
  reviewStudies,
  reviewStudyTaxonomy,
  reviewTaxonomyNodes,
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
  summarizeGapVerification,
} from "@/lib/extraction-templates";
import { computePrismaCounts, renderPrismaSvg } from "@/lib/prisma";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import {
  buildVosviewerCsv,
  computeSynthesisCharts,
  renderQualitySvg,
  renderReviewLatex,
  renderReviewMarkdown,
  renderSynthesisSvg,
  summarizeQualityAssessments,
} from "@/lib/review-synthesis";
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

  if (
    format === "quality-svg" ||
    format === "synthesis-svg" ||
    format === "markdown" ||
    format === "latex" ||
    format === "vosviewer-csv"
  ) {
    const [studies, qCriteria, qAssessments, taxNodes, taxLinks, extFields, extValues] = await Promise.all([
      db
        .select({
          id: reviewStudies.id,
          paperCode: reviewStudies.paperCode,
          pool: reviewStudies.pool,
          discoveryMethod: reviewStudies.discoveryMethod,
          screeningStage: reviewStudies.screeningStage,
          finalDecision: reviewStudies.finalDecision,
          fullTextStatus: reviewStudies.fullTextStatus,
          exclusionCriterionId: reviewStudies.exclusionCriterionId,
          exclusionReason: reviewStudies.exclusionReason,
          abstract: reviewStudies.abstract,
          citationKey: libraryReferences.citationKey,
          entryType: libraryReferences.entryType,
          title: libraryReferences.title,
          authors: libraryReferences.authors,
          year: libraryReferences.year,
          venue: libraryReferences.venue,
          doi: libraryReferences.doi,
        })
        .from(reviewStudies)
        .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
        .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, access.review.id)))
        .orderBy(asc(reviewStudies.paperCode)),
      db
        .select({ id: reviewQualityCriteria.id, code: reviewQualityCriteria.code, question: reviewQualityCriteria.question })
        .from(reviewQualityCriteria)
        .where(and(eq(reviewQualityCriteria.tenantId, ctx.tenant.id), eq(reviewQualityCriteria.reviewId, access.review.id)))
        .orderBy(asc(reviewQualityCriteria.position)),
      db
        .select({
          studyId: reviewQualityAssessments.studyId,
          criterionId: reviewQualityAssessments.criterionId,
          judgment: reviewQualityAssessments.judgment,
        })
        .from(reviewQualityAssessments)
        .where(
          and(
            eq(reviewQualityAssessments.tenantId, ctx.tenant.id),
            eq(reviewQualityAssessments.reviewId, access.review.id),
          ),
        ),
      db
        .select({ id: reviewTaxonomyNodes.id, name: reviewTaxonomyNodes.name })
        .from(reviewTaxonomyNodes)
        .where(and(eq(reviewTaxonomyNodes.tenantId, ctx.tenant.id), eq(reviewTaxonomyNodes.reviewId, access.review.id)))
        .orderBy(asc(reviewTaxonomyNodes.position)),
      db
        .select({ studyId: reviewStudyTaxonomy.studyId, nodeId: reviewStudyTaxonomy.nodeId })
        .from(reviewStudyTaxonomy)
        .where(and(eq(reviewStudyTaxonomy.tenantId, ctx.tenant.id), eq(reviewStudyTaxonomy.reviewId, access.review.id))),
      db
        .select({ id: reviewExtractionFields.id, label: reviewExtractionFields.label })
        .from(reviewExtractionFields)
        .where(
          and(
            eq(reviewExtractionFields.tenantId, ctx.tenant.id),
            eq(reviewExtractionFields.reviewId, access.review.id),
          ),
        )
        .orderBy(asc(reviewExtractionFields.position)),
      db
        .select({
          studyId: reviewExtractionValues.studyId,
          fieldId: reviewExtractionValues.fieldId,
          status: reviewExtractionValues.status,
        })
        .from(reviewExtractionValues)
        .where(
          and(
            eq(reviewExtractionValues.tenantId, ctx.tenant.id),
            eq(reviewExtractionValues.reviewId, access.review.id),
          ),
        ),
    ]);

    const includedStudies = studies.filter((s) => s.pool === "formal" && s.finalDecision === "included");
    const targetStudies = params.get("scope") === "all" ? studies : includedStudies;
    const targetIds = targetStudies.map((s) => s.id);
    const qualitySummary = summarizeQualityAssessments(qCriteria, targetIds, qAssessments);

    if (format === "quality-svg") {
      return new Response(renderQualitySvg(qualitySummary), {
        headers: headers("image/svg+xml; charset=utf-8", "review-quality-appraisal.svg"),
      });
    }

    const chartsData = computeSynthesisCharts(targetStudies, taxNodes, taxLinks, extFields, extValues);
    if (format === "synthesis-svg") {
      return new Response(renderSynthesisSvg(chartsData), {
        headers: headers("image/svg+xml; charset=utf-8", "review-synthesis-charts.svg"),
      });
    }

    if (format === "vosviewer-csv") {
      const nodeNameById = new Map(taxNodes.map((n) => [n.id, n.name]));
      const namesByStudy = new Map<string, string[]>();
      for (const link of taxLinks) {
        const name = nodeNameById.get(link.nodeId);
        if (!name) continue;
        const arr = namesByStudy.get(link.studyId) ?? [];
        arr.push(name);
        namesByStudy.set(link.studyId, arr);
      }
      return new Response(buildVosviewerCsv(targetStudies, namesByStudy), {
        headers: headers("text/csv; charset=utf-8", "review-vosviewer-scopus.csv"),
      });
    }

    // markdown or latex
    const [rqs, criteria, searches, gaps, gapLinks] = await Promise.all([
      db
        .select({ code: reviewQuestions.code, question: reviewQuestions.question })
        .from(reviewQuestions)
        .where(eq(reviewQuestions.reviewId, access.review.id))
        .orderBy(asc(reviewQuestions.position)),
      db
        .select({ id: reviewCriteria.id, kind: reviewCriteria.kind, code: reviewCriteria.code, description: reviewCriteria.description })
        .from(reviewCriteria)
        .where(eq(reviewCriteria.reviewId, access.review.id))
        .orderBy(asc(reviewCriteria.position)),
      db
        .select({
          phase: reviewSearches.phase,
          databaseName: reviewSearches.databaseName,
          queryString: reviewSearches.queryString,
          recordsRetrieved: reviewSearches.recordsRetrieved,
          duplicatesRemoved: reviewSearches.duplicatesRemoved,
        })
        .from(reviewSearches)
        .where(and(eq(reviewSearches.tenantId, ctx.tenant.id), eq(reviewSearches.reviewId, access.review.id))),
      db
        .select({
          id: reviewGaps.id,
          title: reviewGaps.title,
          status: reviewGaps.status,
          cautiousFormulation: reviewGaps.cautiousFormulation,
        })
        .from(reviewGaps)
        .where(and(eq(reviewGaps.tenantId, ctx.tenant.id), eq(reviewGaps.reviewId, access.review.id))),
      db
        .select({ gapId: reviewGapLinks.gapId, stance: reviewGapLinks.stance })
        .from(reviewGapLinks)
        .where(and(eq(reviewGapLinks.tenantId, ctx.tenant.id), eq(reviewGapLinks.reviewId, access.review.id))),
    ]);

    const criteriaById = new Map(criteria.map((c) => [c.id, { code: c.code, description: c.description }]));
    const prisma = computePrismaCounts(searches, studies, criteriaById);
    const bundle = {
      title: access.review.title,
      topic: access.review.topic,
      objective: access.review.objective,
      phase: access.review.phase,
      frameworkType: access.review.frameworkType,
      frameworkData: access.review.frameworkData as Record<string, string | undefined>,
      synthesisApproach: access.review.synthesisApproach,
      synthesisRationale: access.review.synthesisRationale,
      draft: access.review.manuscriptDraft,
      rqs,
      criteria: criteria.map((c) => ({ kind: c.kind, code: c.code, description: c.description })),
      searches: searches
        .filter((s) => s.phase === "formal")
        .map((s) => ({
          databaseName: s.databaseName,
          queryString: s.queryString,
          recordsRetrieved: s.recordsRetrieved,
          duplicatesRemoved: s.duplicatesRemoved,
        })),
      prisma,
      qualitySummary,
      taxonomy: chartsData.byTaxonomy.map((t) => ({ name: t.name, count: t.count })),
      gaps: gaps.map((g) => {
        const stats = summarizeGapVerification(gapLinks.filter((l) => l.gapId === g.id));
        return {
          title: g.title,
          status: g.status,
          cautiousFormulation: g.cautiousFormulation,
          supportsCount: stats.supportsCount,
          challengesCount: stats.challengesCount,
        };
      }),
      studies: targetStudies.map((s) => ({
        paperCode: s.paperCode,
        citationKey: s.citationKey,
        title: s.title,
        authors: s.authors,
        year: s.year,
        venue: s.venue,
      })),
    };

    if (format === "markdown") {
      return new Response(renderReviewMarkdown(bundle), {
        headers: headers("text/markdown; charset=utf-8", "review-manuscript.md"),
      });
    }
    return new Response(renderReviewLatex(bundle), {
      headers: headers("application/x-tex; charset=utf-8", "review-manuscript.tex"),
    });
  }

  if (format !== "bib" && format !== "ris") {
    return Response.json(
      {
        error:
          "Unsupported format. Use prisma-svg, bib, ris, csv-inventory, csv-extraction, csv-gaps, csv-existing-reviews, quality-svg, synthesis-svg, markdown, latex, or vosviewer-csv.",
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
