// =============================================================
// SCREENING & PRISMA 2020 ACTIONS (Phase 2)
// Handles solo & dual-blind voting, mandatory full-text exclusion
// reasons, manager conflict resolution, full-text retrieval status,
// and PRISMA 2020 checklist updates.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  REVIEW_FULL_TEXT_STATUSES,
  REVIEW_SCREENING_STAGES,
  REVIEW_VOTE_CHOICES,
  literatureReviews,
  reviewChecklists,
  reviewCriteria,
  reviewQuestions,
  reviewScreeningVotes,
  reviewStudies,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import type { FormState } from "@/lib/form-state";
import { evaluateDualBlindStage } from "@/lib/prisma";
import { getTenantReviewAccess } from "@/lib/reviews";
import { denyAccess } from "@/lib/security-log";
import { requireTenantAccess } from "@/lib/tenant";

async function loadReview(formData: FormData, opts?: { requireManager?: boolean }) {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const access = await getTenantReviewAccess(ctx, String(formData.get("reviewId") ?? ""));
  if (!access) notFound();
  if (!access.canView) return denyAccess(ctx.user, "access review screening", ctx.tenant.id);
  if (opts?.requireManager && !access.canManage) {
    return denyAccess(ctx.user, "resolve screening conflict", ctx.tenant.id);
  }
  return { ctx, access };
}

function refreshScreening(basePath: string, reviewId: string) {
  revalidatePath(`${basePath}/reviews/${reviewId}`);
  revalidatePath(`${basePath}/reviews/${reviewId}/searches`);
  revalidatePath(`${basePath}/reviews/${reviewId}/screening`);
  revalidatePath(`${basePath}/reviews/${reviewId}/studies`);
  revalidatePath(`${basePath}/reviews/${reviewId}/landscape`);
}

// Validate exclusion criterion belongs to this review with kind="exclusion"
async function validateExclusionCriterion(reviewId: string, criterionId: string | null) {
  if (!criterionId) return null;
  const [row] = await db
    .select({ id: reviewCriteria.id, code: reviewCriteria.code, description: reviewCriteria.description })
    .from(reviewCriteria)
    .where(
      and(
        eq(reviewCriteria.id, criterionId),
        eq(reviewCriteria.reviewId, reviewId),
        eq(reviewCriteria.kind, "exclusion"),
      ),
    );
  return row ?? null;
}

// Validate rqIds belong to this review
async function validateRqIds(reviewId: string, candidateIds: string[]): Promise<string[]> {
  if (candidateIds.length === 0) return [];
  const rows = await db
    .select({ id: reviewQuestions.id })
    .from(reviewQuestions)
    .where(eq(reviewQuestions.reviewId, reviewId));
  const allowed = new Set(rows.map((r) => r.id));
  return [...new Set(candidateIds.filter((id) => allowed.has(id)))];
}

// ---------------- CAST SCREENING VOTE ----------------

const VoteSchema = z.object({
  studyId: z.string().min(1).max(100),
  stage: z.enum(REVIEW_SCREENING_STAGES),
  vote: z.enum(REVIEW_VOTE_CHOICES),
  criterionId: z.string().max(100),
  reason: z.string().trim().max(500),
});

export async function castScreeningVote(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const raw = {
    studyId: String(formData.get("studyId") ?? ""),
    stage: String(formData.get("stage") ?? "title_abstract"),
    vote: String(formData.get("vote") ?? ""),
    criterionId: String(formData.get("criterionId") ?? ""),
    reason: String(formData.get("reason") ?? ""),
  };
  const parsed = VoteSchema.safeParse(raw);
  if (!parsed.success) return { message: "Choose a valid vote." };
  const d = parsed.data;

  const [study] = await db
    .select()
    .from(reviewStudies)
    .where(
      and(
        eq(reviewStudies.id, d.studyId),
        eq(reviewStudies.reviewId, review.id),
        eq(reviewStudies.tenantId, ctx.tenant.id),
      ),
    );
  if (!study) return { message: "Study not found." };
  if (study.pool !== "formal") {
    return { message: "Exploratory studies cannot be formally screened. Promote it to the formal pool first." };
  }
  if (study.screeningStage !== d.stage || study.finalDecision !== "pending") {
    return { message: "This study is no longer pending at that stage." };
  }

  let criterion: { id: string; code: string; description: string } | null = null;
  if (d.criterionId) {
    criterion = await validateExclusionCriterion(review.id, d.criterionId);
    if (!criterion) return { message: "Selected exclusion criterion does not belong to this review." };
  }

  // Mandatory exclusion reason at full-text stage (§22)
  if (d.stage === "full_text" && d.vote === "exclude" && !criterion && !d.reason) {
    return { message: "At the full-text stage, choose an exclusion criterion (EC) or write a reason before excluding." };
  }

  const validRqIds =
    d.stage === "full_text" && d.vote === "include"
      ? await validateRqIds(
          review.id,
          formData.getAll("rqIds").map((v) => String(v).slice(0, 100)),
        )
      : study.rqIds;

  const outcome = await db.transaction(async (tx) => {
    await tx
      .insert(reviewScreeningVotes)
      .values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        studyId: study.id,
        stage: d.stage,
        reviewerId: ctx.user.id,
        vote: d.vote,
        criterionId: criterion?.id ?? null,
        reason: d.reason || null,
        decidedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [reviewScreeningVotes.studyId, reviewScreeningVotes.stage, reviewScreeningVotes.reviewerId],
        set: {
          vote: d.vote,
          criterionId: criterion?.id ?? null,
          reason: d.reason || null,
          decidedAt: new Date(),
        },
      });

    let msg = "Vote recorded";

    if (review.screeningMode === "single") {
      if (d.vote === "maybe") {
        msg = "Marked as Maybe (still pending)";
      } else if (d.stage === "title_abstract") {
        if (d.vote === "include") {
          await tx
            .update(reviewStudies)
            .set({
              screeningStage: "full_text",
              fullTextStatus: study.fullTextStatus === "unknown" ? "sought" : study.fullTextStatus,
              readingStatus: "full_text_needed",
              updatedAt: new Date(),
            })
            .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
          msg = `${study.paperCode} advanced to full-text screening`;
        } else {
          await tx
            .update(reviewStudies)
            .set({
              finalDecision: "excluded_ta",
              readingStatus: "excluded",
              exclusionCriterionId: criterion?.id ?? null,
              exclusionReason: d.reason || null,
              updatedAt: new Date(),
            })
            .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
          msg = `${study.paperCode} excluded at title/abstract stage`;
        }
      } else {
        // full_text stage
        if (d.vote === "include") {
          await tx
            .update(reviewStudies)
            .set({
              finalDecision: "included",
              fullTextStatus: "retrieved",
              readingStatus: "included",
              rqIds: validRqIds,
              exclusionCriterionId: null,
              exclusionReason: null,
              updatedAt: new Date(),
            })
            .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
          msg = `${study.paperCode} included in review`;
        } else {
          await tx
            .update(reviewStudies)
            .set({
              finalDecision: "excluded_ft",
              fullTextStatus: "retrieved",
              readingStatus: "excluded",
              exclusionCriterionId: criterion?.id ?? null,
              exclusionReason: d.reason || null,
              updatedAt: new Date(),
            })
            .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
          msg = `${study.paperCode} excluded at full-text stage`;
        }
      }
    } else {
      // Dual-blind mode: inspect all votes at this stage
      const allVotes = await tx
        .select({
          reviewerId: reviewScreeningVotes.reviewerId,
          vote: reviewScreeningVotes.vote,
          criterionId: reviewScreeningVotes.criterionId,
          reason: reviewScreeningVotes.reason,
        })
        .from(reviewScreeningVotes)
        .where(
          and(
            eq(reviewScreeningVotes.studyId, study.id),
            eq(reviewScreeningVotes.stage, d.stage),
            eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
          ),
        );
      const evalResult = evaluateDualBlindStage(allVotes);

      if (evalResult.status === "awaiting_second") {
        msg = "Vote saved (blinded until a second reviewer votes)";
      } else if (evalResult.status === "conflict") {
        msg = `Conflict recorded on ${study.paperCode} — awaiting supervisor resolution`;
      } else if (evalResult.status === "agreed_include") {
        if (d.stage === "title_abstract") {
          await tx
            .update(reviewStudies)
            .set({
              screeningStage: "full_text",
              fullTextStatus: study.fullTextStatus === "unknown" ? "sought" : study.fullTextStatus,
              readingStatus: "full_text_needed",
              updatedAt: new Date(),
            })
            .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
          msg = `Consensus reached: ${study.paperCode} advanced to full-text`;
        } else {
          await tx
            .update(reviewStudies)
            .set({
              finalDecision: "included",
              fullTextStatus: "retrieved",
              readingStatus: "included",
              rqIds: validRqIds,
              updatedAt: new Date(),
            })
            .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
          msg = `Consensus reached: ${study.paperCode} included`;
        }
      } else if (evalResult.status === "agreed_exclude") {
        const pickedCrit = allVotes.find((v) => v.criterionId)?.criterionId ?? null;
        const pickedReason = allVotes.find((v) => v.reason)?.reason ?? null;
        await tx
          .update(reviewStudies)
          .set({
            finalDecision: d.stage === "title_abstract" ? "excluded_ta" : "excluded_ft",
            fullTextStatus: d.stage === "full_text" ? "retrieved" : study.fullTextStatus,
            readingStatus: "excluded",
            exclusionCriterionId: pickedCrit,
            exclusionReason: pickedReason,
            updatedAt: new Date(),
          })
          .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
        msg = `Consensus reached: ${study.paperCode} excluded`;
      }
    }

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `voted ${d.vote} on ${study.paperCode} (${d.stage.replace("_", "/")})`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );

    return msg;
  });

  refreshScreening(ctx.basePath, review.id);
  return { success: outcome };
}

// ---------------- CONFLICT RESOLUTION (MANAGERS ONLY) ----------------

const ResolveSchema = z.object({
  studyId: z.string().min(1).max(100),
  resolution: z.enum(["advance_ft", "excluded_ta", "included", "excluded_ft", "background_only"]),
  criterionId: z.string().max(100),
  reason: z.string().trim().max(500),
});

export async function resolveScreeningConflict(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;

  const parsed = ResolveSchema.safeParse({
    studyId: String(formData.get("studyId") ?? ""),
    resolution: String(formData.get("resolution") ?? ""),
    criterionId: String(formData.get("criterionId") ?? ""),
    reason: String(formData.get("reason") ?? ""),
  });
  if (!parsed.success) return { message: "Choose a valid conflict resolution." };
  const d = parsed.data;

  const [study] = await db
    .select()
    .from(reviewStudies)
    .where(
      and(
        eq(reviewStudies.id, d.studyId),
        eq(reviewStudies.reviewId, review.id),
        eq(reviewStudies.tenantId, ctx.tenant.id),
      ),
    );
  if (!study) return { message: "Study not found." };

  let criterion: { id: string } | null = null;
  if (d.criterionId) {
    criterion = await validateExclusionCriterion(review.id, d.criterionId);
    if (!criterion) return { message: "Invalid exclusion criterion." };
  }
  if (d.resolution === "excluded_ft" && !criterion && !d.reason) {
    return { message: "Full-text exclusion requires an exclusion criterion (EC) or reason." };
  }

  const validRqIds =
    d.resolution === "included"
      ? await validateRqIds(
          review.id,
          formData.getAll("rqIds").map((v) => String(v).slice(0, 100)),
        )
      : study.rqIds;

  await db.transaction(async (tx) => {
    if (d.resolution === "advance_ft") {
      await tx
        .update(reviewStudies)
        .set({
          screeningStage: "full_text",
          finalDecision: "pending",
          fullTextStatus: study.fullTextStatus === "unknown" ? "sought" : study.fullTextStatus,
          readingStatus: "full_text_needed",
          updatedAt: new Date(),
        })
        .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
    } else if (d.resolution === "excluded_ta") {
      await tx
        .update(reviewStudies)
        .set({
          finalDecision: "excluded_ta",
          readingStatus: "excluded",
          exclusionCriterionId: criterion?.id ?? null,
          exclusionReason: d.reason || null,
          updatedAt: new Date(),
        })
        .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
    } else if (d.resolution === "included") {
      await tx
        .update(reviewStudies)
        .set({
          finalDecision: "included",
          fullTextStatus: "retrieved",
          readingStatus: "included",
          rqIds: validRqIds,
          exclusionCriterionId: null,
          exclusionReason: null,
          updatedAt: new Date(),
        })
        .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
    } else if (d.resolution === "excluded_ft") {
      await tx
        .update(reviewStudies)
        .set({
          finalDecision: "excluded_ft",
          fullTextStatus: "retrieved",
          readingStatus: "excluded",
          exclusionCriterionId: criterion?.id ?? null,
          exclusionReason: d.reason || null,
          updatedAt: new Date(),
        })
        .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
    } else {
      await tx
        .update(reviewStudies)
        .set({
          finalDecision: "background_only",
          readingStatus: "background_only",
          exclusionReason: d.reason || null,
          updatedAt: new Date(),
        })
        .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
    }

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `resolved screening conflict on ${study.paperCode} → ${d.resolution.replace(/_/g, " ")}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshScreening(ctx.basePath, review.id);
  return { success: `Conflict resolved for ${study.paperCode}` };
}

// ---------------- FULL-TEXT STATUS & BACKGROUND ONLY ----------------

export async function updateFullTextStatus(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");
  const statusParsed = z.enum(REVIEW_FULL_TEXT_STATUSES).safeParse(String(formData.get("fullTextStatus") ?? ""));
  if (!statusParsed.success) return { message: "Choose a valid full-text status." };

  const markBackground = formData.get("markBackground") === "1";

  await db
    .update(reviewStudies)
    .set({
      fullTextStatus: statusParsed.data,
      ...(markBackground && { finalDecision: "background_only" as const, readingStatus: "background_only" as const }),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(reviewStudies.id, studyId),
        eq(reviewStudies.reviewId, review.id),
        eq(reviewStudies.tenantId, ctx.tenant.id),
      ),
    );

  refreshScreening(ctx.basePath, review.id);
  return { success: markBackground ? "Moved to background only" : "Full-text status updated" };
}

// ---------------- PRISMA 2020 CHECKLIST ----------------

export async function updatePrismaChecklistItem(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const itemId = String(formData.get("itemId") ?? "");
  const mode = String(formData.get("mode") ?? "toggle");
  const note = String(formData.get("note") ?? "").trim().slice(0, 300);

  const [item] = await db
    .select()
    .from(reviewChecklists)
    .where(
      and(
        eq(reviewChecklists.id, itemId),
        eq(reviewChecklists.reviewId, review.id),
        eq(reviewChecklists.kind, "prisma_2020"),
      ),
    );
  if (!item) return { message: "PRISMA checklist item not found." };

  if (mode === "note") {
    await db
      .update(reviewChecklists)
      .set({ note: note || null, updatedById: ctx.user.id, updatedAt: new Date() })
      .where(and(eq(reviewChecklists.id, item.id), eq(reviewChecklists.reviewId, review.id)));
    refreshScreening(ctx.basePath, review.id);
    return { success: "Location note saved" };
  }

  const nextDone = !item.done;
  await db
    .update(reviewChecklists)
    .set({ done: nextDone, updatedById: ctx.user.id, updatedAt: new Date() })
    .where(and(eq(reviewChecklists.id, item.id), eq(reviewChecklists.reviewId, review.id)));

  refreshScreening(ctx.basePath, review.id);
  return { success: nextDone ? "PRISMA item checked" : "PRISMA item unchecked" };
}
