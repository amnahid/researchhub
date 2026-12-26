// =============================================================
// LANDSCAPE & VERIFICATION MATRICES ACTIONS (Phase 3)
//   • Existing-Review Comparison Matrix (§8 — Review-of-Reviews)
//   • Debate & Research-Gap Verification Matrix (§7 & §15)
// Every action verifies tenant membership, review access, and
// cross-tenant / cross-review study link integrity.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  EXISTING_REVIEW_TYPES,
  GAP_LINK_STANCES,
  GAP_STATUSES,
  OVERLAP_DECISIONS,
  literatureReviews,
  reviewExistingReviews,
  reviewGapLinks,
  reviewGaps,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { DEFAULT_EXISTING_REVIEW_DIMENSIONS } from "@/lib/extraction-templates";
import type { FormState } from "@/lib/form-state";
import { getTenantReviewAccess, validateReviewStudyLink } from "@/lib/reviews";
import { denyAccess } from "@/lib/security-log";
import { requireTenantAccess } from "@/lib/tenant";

async function loadReview(formData: FormData) {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const access = await getTenantReviewAccess(ctx, String(formData.get("reviewId") ?? ""));
  if (!access) notFound();
  if (!access.canView) return denyAccess(ctx.user, "access review landscape", ctx.tenant.id);
  return { ctx, access };
}

function refreshLandscape(basePath: string, reviewId: string) {
  revalidatePath(`${basePath}/reviews/${reviewId}`);
  revalidatePath(`${basePath}/reviews/${reviewId}/studies`);
  revalidatePath(`${basePath}/reviews/${reviewId}/landscape`);
  revalidatePath(`${basePath}/reviews/${reviewId}/synthesis`);
  revalidatePath(`${basePath}/reviews/${reviewId}/manuscript`);
}

function optionalYear(raw: string): number | null | "invalid" {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d{4}$/.test(trimmed)) return "invalid";
  const n = Number.parseInt(trimmed, 10);
  if (n < 1900 || n > 2100) return "invalid";
  return n;
}

// ---------------- CONFIGURE REVIEW-OF-REVIEWS MATRIX ----------------

export async function updateExistingReviewMatrixConfig(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const rawDims = String(formData.get("dimensionsRaw") ?? "");
  const dims = [
    ...new Set(
      rawDims
        .split(/[\n,]/)
        .map((s) => s.trim().slice(0, 80))
        .filter(Boolean),
    ),
  ].slice(0, 10);
  if (dims.length === 0) {
    return { message: "Add at least one comparison dimension column." };
  }

  const proposedCoverageNote = String(formData.get("proposedCoverageNote") ?? "").trim().slice(0, 100);
  const proposedCells: Record<string, string> = {};
  for (const dim of dims) {
    const rawVal = String(formData.get(`proposed__${dim}`) ?? "Yes").trim().slice(0, 60);
    proposedCells[dim] = rawVal || "Yes";
  }

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        existingReviewDimensions: dims,
        proposedCoverageNote: proposedCoverageNote || null,
        proposedDimensionCells: proposedCells,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: "updated existing-review comparison matrix columns",
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshLandscape(ctx.basePath, review.id);
  return { success: "Matrix columns updated" };
}

// ---------------- SAVE / DELETE EXISTING REVIEW ----------------

const ExistingReviewSchema = z.object({
  existingReviewId: z.string().max(100),
  studyId: z.string().max(100),
  title: z.string().trim().min(3, "Enter the review title.").max(300),
  authorsYear: z.string().trim().min(2, "Enter authors and year.").max(120),
  reviewType: z.enum(EXISTING_REVIEW_TYPES),
  databasesSearched: z.string().trim().max(500),
  criteriaSummary: z.string().trim().max(1000),
  limitations: z.string().trim().max(1500),
  overlapDecision: z.enum(OVERLAP_DECISIONS),
});

export async function saveExistingReview(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = ExistingReviewSchema.safeParse({
    existingReviewId: String(formData.get("existingReviewId") ?? ""),
    studyId: String(formData.get("studyId") ?? ""),
    title: String(formData.get("title") ?? ""),
    authorsYear: String(formData.get("authorsYear") ?? ""),
    reviewType: String(formData.get("reviewType") ?? "systematic_review"),
    databasesSearched: String(formData.get("databasesSearched") ?? ""),
    criteriaSummary: String(formData.get("criteriaSummary") ?? ""),
    limitations: String(formData.get("limitations") ?? ""),
    overlapDecision: String(formData.get("overlapDecision") ?? "omits_dimension"),
  });
  if (!parsed.success) {
    return {
      message: "Please fix the existing-review fields.",
      errors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  const d = parsed.data;

  const publicationYear = optionalYear(String(formData.get("publicationYear") ?? ""));
  const coverageStartYear = optionalYear(String(formData.get("coverageStartYear") ?? ""));
  const coverageEndYear = optionalYear(String(formData.get("coverageEndYear") ?? ""));
  if (publicationYear === "invalid" || coverageStartYear === "invalid" || coverageEndYear === "invalid") {
    return { message: "Years must be 4-digit numbers between 1900 and 2100." };
  }
  if (coverageStartYear !== null && coverageEndYear !== null && coverageEndYear < coverageStartYear) {
    return { message: "Coverage end year cannot be before coverage start year." };
  }

  let studyId: string | null = null;
  if (d.studyId) {
    const valid = await validateReviewStudyLink(ctx.tenant.id, review.id, d.studyId);
    if (!valid) return { message: "Linked study does not belong to this review." };
    studyId = d.studyId;
  }

  const dimensions =
    review.existingReviewDimensions.length > 0
      ? review.existingReviewDimensions
      : DEFAULT_EXISTING_REVIEW_DIMENSIONS;
  const matrixCells: Record<string, string> = {};
  dimensions.forEach((dim, idx) => {
    const val = String(formData.get(`dim__${idx}`) ?? "").trim().slice(0, 80);
    if (val) matrixCells[dim] = val;
  });

  await db.transaction(async (tx) => {
    if (d.existingReviewId) {
      await tx
        .update(reviewExistingReviews)
        .set({
          studyId,
          title: d.title,
          authorsYear: d.authorsYear,
          reviewType: d.reviewType,
          publicationYear,
          coverageStartYear,
          coverageEndYear,
          databasesSearched: d.databasesSearched || null,
          criteriaSummary: d.criteriaSummary || null,
          limitations: d.limitations || null,
          overlapDecision: d.overlapDecision,
          matrixCells,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(reviewExistingReviews.id, d.existingReviewId),
            eq(reviewExistingReviews.tenantId, ctx.tenant.id),
            eq(reviewExistingReviews.reviewId, review.id),
          ),
        );
    } else {
      await tx.insert(reviewExistingReviews).values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        studyId,
        title: d.title,
        authorsYear: d.authorsYear,
        reviewType: d.reviewType,
        publicationYear,
        coverageStartYear,
        coverageEndYear,
        databasesSearched: d.databasesSearched || null,
        criteriaSummary: d.criteriaSummary || null,
        limitations: d.limitations || null,
        overlapDecision: d.overlapDecision,
        matrixCells,
        createdById: ctx.user.id,
      });
    }
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `${d.existingReviewId ? "updated" : "added"} existing review "${d.authorsYear}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshLandscape(ctx.basePath, review.id);
  return { success: d.existingReviewId ? `Updated ${d.authorsYear}` : `Added ${d.authorsYear} to comparison matrix` };
}

export async function deleteExistingReview(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const existingReviewId = String(formData.get("existingReviewId") ?? "");

  const [deleted] = await db
    .delete(reviewExistingReviews)
    .where(
      and(
        eq(reviewExistingReviews.id, existingReviewId),
        eq(reviewExistingReviews.tenantId, ctx.tenant.id),
        eq(reviewExistingReviews.reviewId, review.id),
      ),
    )
    .returning({ authorsYear: reviewExistingReviews.authorsYear });
  if (!deleted) return { message: "Existing review not found." };

  await db
    .update(literatureReviews)
    .set({ updatedAt: new Date() })
    .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

  refreshLandscape(ctx.basePath, review.id);
  return { success: `Removed ${deleted.authorsYear}` };
}

// ---------------- RESEARCH GAPS & VERIFICATION LINKS ----------------

const GapSchema = z.object({
  title: z.string().trim().min(3, "Gap title must be at least 3 characters.").max(200),
  cautiousFormulation: z.string().trim().max(1500),
  debateSignal: z.string().trim().max(100),
  previousReviewsChecked: z.string().trim().max(1000),
  importanceNote: z.string().trim().max(1000),
  scopeNote: z.string().trim().max(1000),
  status: z.enum(GAP_STATUSES),
});

export async function createResearchGap(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = GapSchema.safeParse({
    title: String(formData.get("title") ?? ""),
    cautiousFormulation: String(formData.get("cautiousFormulation") ?? ""),
    debateSignal: String(formData.get("debateSignal") ?? ""),
    previousReviewsChecked: String(formData.get("previousReviewsChecked") ?? ""),
    importanceNote: String(formData.get("importanceNote") ?? ""),
    scopeNote: String(formData.get("scopeNote") ?? ""),
    status: String(formData.get("status") ?? "candidate"),
  });
  if (!parsed.success) {
    return {
      message: "Please fix the research gap details.",
      errors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  const d = parsed.data;

  await db.transaction(async (tx) => {
    await tx.insert(reviewGaps).values({
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      title: d.title,
      cautiousFormulation: d.cautiousFormulation || null,
      debateSignal: d.debateSignal || null,
      previousReviewsChecked: d.previousReviewsChecked || null,
      importanceNote: d.importanceNote || null,
      scopeNote: d.scopeNote || null,
      status: d.status,
      createdById: ctx.user.id,
    });
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `added candidate research gap "${d.title.slice(0, 60)}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshLandscape(ctx.basePath, review.id);
  return { success: "Research gap added" };
}

export async function updateResearchGapStatus(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const gapId = String(formData.get("gapId") ?? "");
  const statusParsed = z.enum(GAP_STATUSES).safeParse(String(formData.get("status") ?? ""));
  if (!statusParsed.success) return { message: "Choose a valid gap status." };

  await db
    .update(reviewGaps)
    .set({ status: statusParsed.data, updatedAt: new Date() })
    .where(
      and(
        eq(reviewGaps.id, gapId),
        eq(reviewGaps.tenantId, ctx.tenant.id),
        eq(reviewGaps.reviewId, review.id),
      ),
    );
  await db
    .update(literatureReviews)
    .set({ updatedAt: new Date() })
    .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

  refreshLandscape(ctx.basePath, review.id);
  return { success: "Gap status updated" };
}

export async function deleteResearchGap(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const gapId = String(formData.get("gapId") ?? "");

  const [deleted] = await db
    .delete(reviewGaps)
    .where(
      and(
        eq(reviewGaps.id, gapId),
        eq(reviewGaps.tenantId, ctx.tenant.id),
        eq(reviewGaps.reviewId, review.id),
      ),
    )
    .returning({ title: reviewGaps.title });
  if (!deleted) return { message: "Research gap not found." };

  await db
    .update(literatureReviews)
    .set({ updatedAt: new Date() })
    .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

  refreshLandscape(ctx.basePath, review.id);
  return { success: "Research gap removed" };
}

const GapLinkSchema = z.object({
  gapId: z.string().min(1).max(100),
  studyId: z.string().min(1, "Select a study.").max(100),
  stance: z.enum(GAP_LINK_STANCES),
  note: z.string().trim().max(500),
});

export async function addGapStudyLink(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = GapLinkSchema.safeParse({
    gapId: String(formData.get("gapId") ?? ""),
    studyId: String(formData.get("studyId") ?? ""),
    stance: String(formData.get("stance") ?? "supports"),
    note: String(formData.get("note") ?? ""),
  });
  if (!parsed.success) return { message: "Select a valid study and stance." };
  const d = parsed.data;

  const [[gap], validStudy] = await Promise.all([
    db
      .select({ id: reviewGaps.id })
      .from(reviewGaps)
      .where(
        and(
          eq(reviewGaps.id, d.gapId),
          eq(reviewGaps.tenantId, ctx.tenant.id),
          eq(reviewGaps.reviewId, review.id),
        ),
      ),
    validateReviewStudyLink(ctx.tenant.id, review.id, d.studyId),
  ]);
  if (!gap) return { message: "Research gap not found." };
  if (!validStudy) return { message: "Selected study does not belong to this review." };

  await db.transaction(async (tx) => {
    await tx
      .insert(reviewGapLinks)
      .values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        gapId: gap.id,
        studyId: d.studyId,
        stance: d.stance,
        note: d.note || null,
      })
      .onConflictDoUpdate({
        target: [reviewGapLinks.gapId, reviewGapLinks.studyId, reviewGapLinks.stance],
        set: { note: d.note || null },
      });
    await tx
      .update(reviewGaps)
      .set({ updatedAt: new Date() })
      .where(and(eq(reviewGaps.id, gap.id), eq(reviewGaps.tenantId, ctx.tenant.id)));
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
  });

  refreshLandscape(ctx.basePath, review.id);
  return { success: "Study linked to research gap" };
}

export async function removeGapStudyLink(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const linkId = String(formData.get("linkId") ?? "");

  const [deleted] = await db
    .delete(reviewGapLinks)
    .where(
      and(
        eq(reviewGapLinks.id, linkId),
        eq(reviewGapLinks.tenantId, ctx.tenant.id),
        eq(reviewGapLinks.reviewId, review.id),
      ),
    )
    .returning({ gapId: reviewGapLinks.gapId });
  if (!deleted) return { message: "Evidence link not found." };

  await db
    .update(reviewGaps)
    .set({ updatedAt: new Date() })
    .where(and(eq(reviewGaps.id, deleted.gapId), eq(reviewGaps.tenantId, ctx.tenant.id)));

  refreshLandscape(ctx.basePath, review.id);
  return { success: "Evidence link removed" };
}
