// =============================================================
// GET /api/t/[slug]/reviews/[id]/export?format=prisma-svg|bib|ris
//   • prisma-svg: standalone PRISMA 2020 two-arm SVG flow diagram
//   • bib / ris:  export review studies (?pool=included|formal|exploratory|all)
// Strictly tenant- and group-permission-checked + rate-limited.
// =============================================================

import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  libraryReferences,
  reviewCriteria,
  reviewSearches,
  reviewStudies,
} from "@/db/schema";
import { toBibtexFile } from "@/lib/bibtex";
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

  if (format !== "bib" && format !== "ris") {
    return Response.json({ error: "Unsupported format. Use prisma-svg, bib, or ris." }, { status: 400 });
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
