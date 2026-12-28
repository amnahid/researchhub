// =============================================================
// SCREENING & PRISMA 2020 ACTIONS (Phase 2)
// Handles solo & dual-blind voting, mandatory full-text exclusion
// reasons, manager conflict resolution, full-text retrieval status,
// and PRISMA 2020 checklist updates.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  REVIEW_FULL_TEXT_STATUSES,
  REVIEW_SCREENING_STAGES,
  REVIEW_VOTE_CHOICES,
  literatureReviews,
  groupMembers,
  tenantMemberships,
  users,
  reviewChecklists,
  reviewCriteria,
  reviewQuestions,
  reviewScreeningVotes,
  reviewWorkspaceState,
  reviewStudies,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import type { FormState } from "@/lib/form-state";
import { prismaChecklistRows, evaluateDualBlindStage } from "@/lib/prisma";
import { requireReviewAccess } from "@/lib/review-access";
import { denyAccess } from "@/lib/security-log";

async function loadReview(formData: FormData, opts?: { requireManager?: boolean }) {
  return requireReviewAccess(formData, {
    requireManager: opts?.requireManager,
    actionLabel: opts?.requireManager ? "resolve screening conflict" : "screen review studies",
  });
}

function refreshScreening(basePath: string, reviewId: string) {
  revalidatePath(`${basePath}/reviews/${reviewId}`);
  revalidatePath(`${basePath}/reviews/${reviewId}/searches`);
  revalidatePath(`${basePath}/reviews/${reviewId}/screening`);
  revalidatePath(`${basePath}/reviews/${reviewId}/studies`);
  revalidatePath(`${basePath}/reviews/${reviewId}/landscape`);
}

// Validate exclusion criterion belongs to this review with kind="exclusion"
async function validateExclusionCriterion(reviewId: string, criterionId: string | null, stage: string) {
  if (!criterionId) return null;
  const [row] = await db
    .select({
      id: reviewCriteria.id,
      code: reviewCriteria.code,
      description: reviewCriteria.description,
      applicability: reviewCriteria.applicability,
    })
    .from(reviewCriteria)
    .where(
      and(eq(reviewCriteria.id, criterionId), eq(reviewCriteria.reviewId, reviewId), eq(reviewCriteria.kind, "exclusion")),
    );
  if (row?.applicability === (stage === "full_text" ? "Title and abstract" : "Full text")) return null;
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
  reason: z.string().trim().max(500, "Keep the decision note under 500 characters."),
});

export async function castScreeningVote(_prev: FormState, formData: FormData): Promise<NonNullable<FormState> & { nextId?: string }> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };

  const raw = {
    studyId: String(formData.get("studyId") ?? ""),
    stage: String(formData.get("stage") ?? "title_abstract"),
    vote: String(formData.get("vote") ?? ""),
    criterionId: String(formData.get("criterionId") ?? ""),
    reason: String(formData.get("reason") ?? ""),
  };
  const parsed = VoteSchema.safeParse(raw);
  if (!parsed.success) {
    const firstErr = Object.values(z.flattenError(parsed.error).fieldErrors).flat()[0];
    return { message: firstErr ?? "Choose a valid vote." };
  }
  const d = parsed.data;

  let criterion: { id: string; code: string; description: string } | null = null;
  if (d.criterionId) {
    criterion = await validateExclusionCriterion(review.id, d.criterionId, d.stage);
    if (!criterion) return { message: "Selected exclusion criterion does not belong to this review." };
  }

  // Mandatory exclusion reason at full-text stage (§22)
  if (d.stage === "full_text" && d.vote === "exclude" && !criterion && !d.reason) {
    return { message: "At the full-text stage, choose an exclusion criterion (EC) or write a reason before excluding." };
  }

  const submittedRqIds =
    d.stage === "full_text" && d.vote === "include"
      ? await validateRqIds(
          review.id,
          formData.getAll("rqIds").map((v) => String(v).slice(0, 100)),
        )
      : null;

  const candidates = formData.getAll("nextCandidate").map(String).slice(0, 100);
  const outcome = await db.transaction(async (tx): Promise<{ ok: true; msg: string; nextId?: string } | { ok: false; err: string }> => {
    const [study] = await tx
      .select()
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.id, d.studyId),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
        ),
      );
    if (!study) return { ok: false, err: "Study not found." };
    if (study.pool !== "formal") {
      return { ok: false, err: "Exploratory studies cannot be formally screened. Promote it to the formal pool first." };
    }
    if (study.screeningStage !== d.stage || study.finalDecision !== "pending") {
      return { ok: false, err: "This study is no longer pending at that stage." };
    }
    if (d.stage === "full_text" && study.fullTextStatus === "not_retrieved") {
      return {
        ok: false,
        err: "This report is marked as not retrieved. Update its retrieval status before screening the full text.",
      };
    }

    // In dual-blind mode, once 2+ reviewers have voted at this stage, votes are frozen
    // so reviewers cannot unblindedly flip votes after seeing peer decisions (protecting IRR).
    if (review.screeningMode === "dual_blind") {
      const priorVotes = await tx
        .select({ reviewerId: reviewScreeningVotes.reviewerId, vote: reviewScreeningVotes.vote })
        .from(reviewScreeningVotes)
        .where(
          and(
            eq(reviewScreeningVotes.studyId, study.id),
            eq(reviewScreeningVotes.stage, d.stage),
            eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
          ),
        );
      if (priorVotes.length >= 2) {
        return {
          ok: false,
          err: "Dual-blind votes are locked once two reviewers have voted. Resolve disagreements in the Conflicts tab.",
        };
      }
    }

    const [currentVote] = await tx.select({
      vote: reviewScreeningVotes.vote, criterionId: reviewScreeningVotes.criterionId, reason: reviewScreeningVotes.reason,
    }).from(reviewScreeningVotes).where(and(
      eq(reviewScreeningVotes.studyId, study.id), eq(reviewScreeningVotes.stage, d.stage),
      eq(reviewScreeningVotes.reviewerId, ctx.user.id), eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
    ));
    if (formData.get("voteBase") !== JSON.stringify(currentVote ?? null)) {
      return { ok: false, err: "Your vote changed elsewhere. Reload to compare it with your private draft." };
    }
    const draftWhere = and(eq(reviewWorkspaceState.tenantId, ctx.tenant.id),
      eq(reviewWorkspaceState.userId, ctx.user.id), eq(reviewWorkspaceState.reviewId, review.id),
      eq(reviewWorkspaceState.key, `draft:vote:${d.stage}:${study.id}`));
    const [draft] = await tx.select().from(reviewWorkspaceState).where(draftWhere);
    if ((draft?.revision ?? null) !== formData.get("draftRevision")) {
      return { ok: false, err: "Your draft changed elsewhere. Reload before voting." };
    }
    if (draft) await tx.delete(reviewWorkspaceState).where(draftWhere);
    const validRqIds = submittedRqIds ?? study.rqIds;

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
    const pendingGuard = and(
      eq(reviewStudies.id, study.id),
      eq(reviewStudies.tenantId, ctx.tenant.id),
      eq(reviewStudies.finalDecision, "pending"),
      eq(reviewStudies.screeningStage, d.stage),
    );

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
            .where(pendingGuard);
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
            .where(pendingGuard);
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
            .where(pendingGuard);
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
            .where(pendingGuard);
          msg = `${study.paperCode} excluded at full-text stage`;
        }
      }
    } else {
      // Dual-blind mode: inspect all votes at this stage in deterministic order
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
        )
        .orderBy(asc(reviewScreeningVotes.decidedAt), asc(reviewScreeningVotes.reviewerId));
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
            .where(pendingGuard);
          msg = `Consensus reached: ${study.paperCode} advanced to full-text`;
        } else {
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
            .where(pendingGuard);
          msg = `Consensus reached: ${study.paperCode} included`;
        }
      } else if (evalResult.status === "agreed_exclude") {
        // At full-text stage, if reviewers chose different ECs, route to Conflicts for PRISMA accuracy
        const distinctCriteria = new Set(allVotes.map((v) => v.criterionId || v.reason?.toLowerCase()));
        if (d.stage === "full_text" && distinctCriteria.size > 1) {
          msg = `Exclusion reason conflict on ${study.paperCode} (reviewers selected different ECs) — awaiting supervisor resolution`;
        } else {
          const primaryVote = allVotes.find((v) => v.criterionId) ?? allVotes.find((v) => v.reason) ?? allVotes[0];
          await tx
            .update(reviewStudies)
            .set({
              finalDecision: d.stage === "title_abstract" ? "excluded_ta" : "excluded_ft",
              fullTextStatus: d.stage === "full_text" ? "retrieved" : study.fullTextStatus,
              readingStatus: "excluded",
              exclusionCriterionId: primaryVote?.criterionId ?? null,
              exclusionReason: primaryVote?.reason ?? null,
              updatedAt: new Date(),
            })
            .where(pendingGuard);
          msg = `Consensus reached: ${study.paperCode} excluded`;
        }
      }
    }

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    // Never leak the actual vote choice into the group activity feed during dual-blind screening
    const activityAction =
      review.screeningMode === "dual_blind"
        ? `submitted a screening vote on ${study.paperCode} (${d.stage.replace("_", "/")})`
        : `voted ${d.vote} on ${study.paperCode} (${d.stage.replace("_", "/")})`;

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: activityAction,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );

    // Preserve the user's filter order, but only advance to a still eligible record.
    if (!candidates.length) return { ok: true, msg };
    const eligible = await tx.select({ id: reviewStudies.id }).from(reviewStudies).where(and(
      eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id),
      inArray(reviewStudies.id, candidates), eq(reviewStudies.pool, "formal"),
      eq(reviewStudies.screeningStage, d.stage), eq(reviewStudies.finalDecision, "pending"),
      d.stage === "full_text" ? ne(reviewStudies.fullTextStatus, "not_retrieved") : undefined,
    ));
    const cast = await tx.select({ id: reviewScreeningVotes.studyId, reviewer: reviewScreeningVotes.reviewerId })
      .from(reviewScreeningVotes).where(and(
        eq(reviewScreeningVotes.tenantId, ctx.tenant.id), eq(reviewScreeningVotes.reviewId, review.id),
        eq(reviewScreeningVotes.stage, d.stage), inArray(reviewScreeningVotes.studyId, candidates),
      ));
    const nextId = candidates.find(id => {
      const votes = cast.filter(v => v.id === id);
      return eligible.some(row => row.id === id) && !votes.some(v => v.reviewer === ctx.user.id)
        && (review.screeningMode !== "dual_blind" || votes.length < 2);
    });
    return { ok: true, msg, nextId };
  });

  if (!outcome.ok) return { message: outcome.err };

  refreshScreening(ctx.basePath, review.id);
  return { success: outcome.msg, nextId: outcome.nextId };
}

// ---------------- CONFLICT RESOLUTION (MANAGERS ONLY) ----------------

const ResolveSchema = z.object({
  studyId: z.string().min(1).max(100),
  resolution: z.enum(["advance_ft", "excluded_ta", "included", "excluded_ft", "background_only"]),
  criterionId: z.string().max(100),
  reason: z.string().trim().max(500, "Keep the resolution note under 500 characters."),
});

export async function resolveScreeningConflict(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };

  const parsed = ResolveSchema.safeParse({
    studyId: String(formData.get("studyId") ?? ""),
    resolution: String(formData.get("resolution") ?? ""),
    criterionId: String(formData.get("criterionId") ?? ""),
    reason: String(formData.get("reason") ?? ""),
  });
  if (!parsed.success) {
    const firstErr = Object.values(z.flattenError(parsed.error).fieldErrors).flat()[0];
    return { message: firstErr ?? "Choose a valid conflict resolution." };
  }
  const d = parsed.data;

  let criterion: { id: string } | null = null;
  if (d.criterionId) {
    criterion = await validateExclusionCriterion(
      review.id,
      d.criterionId,
      d.resolution === "excluded_ft" ? "full_text" : "title_abstract",
    );
    if (!criterion) return { message: "Invalid exclusion criterion." };
  }
  if (d.resolution === "excluded_ft" && !criterion && !d.reason) {
    return { message: "Full-text exclusion requires an exclusion criterion (EC) or reason." };
  }

  const submittedRqIds =
    d.resolution === "included"
      ? await validateRqIds(
          review.id,
          formData.getAll("rqIds").map((v) => String(v).slice(0, 100)),
        )
      : null;

  const res = await db.transaction(async (tx): Promise<{ ok: true; paperCode: string } | { ok: false; err: string }> => {
    const [study] = await tx
      .select()
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.id, d.studyId),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
        ),
      );
    if (!study) return { ok: false, err: "Study not found." };
    if (study.pool !== "formal") return { ok: false, err: "Only formal studies can be resolved here." };
    if (study.finalDecision !== "pending") return { ok: false, err: "This study already has a final decision." };

    const votes = await tx
      .select()
      .from(reviewScreeningVotes)
      .where(
        and(
          eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
          eq(reviewScreeningVotes.reviewId, review.id),
          eq(reviewScreeningVotes.studyId, study.id),
          eq(reviewScreeningVotes.stage, study.screeningStage),
        ),
      );
    const state = evaluateDualBlindStage(votes).status;
    const disagreement =
      study.screeningStage === "full_text" &&
      state === "agreed_exclude" &&
      new Set(votes.map((v) => v.criterionId || v.reason?.toLowerCase())).size > 1;
    if (review.screeningMode !== "dual_blind" || (!disagreement && state !== "conflict"))
      return { ok: false, err: "There is no active conflict for this study." };
    const validForStage =
      study.screeningStage === "title_abstract"
        ? ["advance_ft", "excluded_ta", "background_only"].includes(d.resolution)
        : ["included", "excluded_ft", "background_only"].includes(d.resolution);
    if (!validForStage) {
      return {
        ok: false,
        err: `Resolution "${d.resolution}" is not valid for the ${study.screeningStage.replace("_", "/")} stage.`,
      };
    }

    const validRqIds = submittedRqIds ?? study.rqIds;
    const pendingGuard = and(
      eq(reviewStudies.id, study.id),
      eq(reviewStudies.tenantId, ctx.tenant.id),
      eq(reviewStudies.finalDecision, "pending"),
    );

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
        .where(pendingGuard);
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
        .where(pendingGuard);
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
        .where(pendingGuard);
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
        .where(pendingGuard);
    } else {
      await tx
        .update(reviewStudies)
        .set({
          finalDecision: "background_only",
          readingStatus: "background_only",
          exclusionReason: d.reason || null,
          updatedAt: new Date(),
        })
        .where(pendingGuard);
    }

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    await tx
      .update(reviewStudies)
      .set({ resolvedById: ctx.user.id, resolvedAt: new Date(), resolutionNote: d.reason || null })
      .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.reviewId, review.id)));
    const rationaleSuffix = d.reason ? ` — ${d.reason.slice(0, 120)}` : "";
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `resolved screening conflict on ${study.paperCode} → ${d.resolution.replace(/_/g, " ")}${rationaleSuffix}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );

    return { ok: true, paperCode: study.paperCode };
  });

  if (!res.ok) return { message: res.err };

  refreshScreening(ctx.basePath, review.id);
  return { success: `Conflict resolved for ${res.paperCode}` };
}

// ---------------- FULL-TEXT STATUS & BACKGROUND ONLY ----------------

export async function updateFullTextStatus(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };
  const studyId = String(formData.get("studyId") ?? "");
  const statusParsed = z.enum(REVIEW_FULL_TEXT_STATUSES).safeParse(String(formData.get("fullTextStatus") ?? ""));
  if (!statusParsed.success) return { message: "Choose a valid full-text status." };

  const markBackground = formData.get("markBackground") === "1";
  if (markBackground && review.screeningMode === "dual_blind" && !access.canManage) {
    return denyAccess(ctx.user, "mark study background-only directly in dual-blind review", ctx.tenant.id);
  }

  const res = await db.transaction(async (tx): Promise<{ ok: true; paperCode: string } | { ok: false; err: string }> => {
    const [study] = await tx
      .select({
        id: reviewStudies.id,
        paperCode: reviewStudies.paperCode,
        pool: reviewStudies.pool,
        finalDecision: reviewStudies.finalDecision,
        screeningStage: reviewStudies.screeningStage,
      })
      .from(reviewStudies)
      .where(
        and(eq(reviewStudies.id, studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
      );
    if (!study) return { ok: false, err: "Study not found." };
    if (study.pool !== "formal") return { ok: false, err: "Only formal studies can update full-text retrieval status." };
    if (study.finalDecision !== "pending") return { ok: false, err: "This study already has a final screening decision." };

    await tx
      .update(reviewStudies)
      .set({
        fullTextStatus: statusParsed.data,
        ...(markBackground && { finalDecision: "background_only" as const, readingStatus: "background_only" as const }),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(reviewStudies.id, study.id),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.finalDecision, "pending"),
        ),
      );
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: markBackground
          ? `marked ${study.paperCode} as background only`
          : `set full-text status for ${study.paperCode} to ${statusParsed.data.replace(/_/g, " ")}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return { ok: true, paperCode: study.paperCode };
  });

  if (!res.ok) return { message: res.err };

  refreshScreening(ctx.basePath, review.id);
  return { success: markBackground ? "Moved to background only" : "Full-text status updated" };
}

// ---------------- PRISMA 2020 CHECKLIST ----------------

export async function updatePrismaChecklistItem(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const key = String(formData.get("itemId") ?? "");
  const template = prismaChecklistRows(review.id).find((row) => row.itemKey === key);
  if (!template) return { message: "Unknown PRISMA item." };
  await db.insert(reviewChecklists).values(template).onConflictDoNothing();
  const mode = String(formData.get("mode") ?? "toggle");
  const note = String(formData.get("note") ?? "")
    .trim()
    .slice(0, 300);

  const [item] = await db
    .select()
    .from(reviewChecklists)
    .where(
      and(
        eq(reviewChecklists.itemKey, key),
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

// ---------------- UNDO / RE-OPEN SCREENING DECISION ----------------

const ReopenSchema = z.object({
  studyId: z.string().min(1).max(100),
  targetStage: z.enum(REVIEW_SCREENING_STAGES),
  reason: z.string().trim().max(300),
});

export async function reopenStudyScreening(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };
  if (review.screeningMode === "dual_blind" && !access.canManage) {
    return denyAccess(ctx.user, "re-open screening decision in dual-blind review", ctx.tenant.id);
  }

  const parsed = ReopenSchema.safeParse({
    studyId: String(formData.get("studyId") ?? ""),
    targetStage: String(formData.get("targetStage") ?? "title_abstract"),
    reason: String(formData.get("reason") ?? ""),
  });
  if (!parsed.success) return { message: "Invalid re-open request." };
  const d = parsed.data;

  const res = await db.transaction(async (tx): Promise<{ ok: true; paperCode: string } | { ok: false; err: string }> => {
    const [study] = await tx
      .select({
        id: reviewStudies.id,
        paperCode: reviewStudies.paperCode,
        pool: reviewStudies.pool,
        screeningStage: reviewStudies.screeningStage,
        finalDecision: reviewStudies.finalDecision,
        fullTextStatus: reviewStudies.fullTextStatus,
        pdfFileName: reviewStudies.pdfFileName,
      })
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.id, d.studyId),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
        ),
      );
    if (!study) return { ok: false, err: "Study not found." };
    if (study.pool !== "formal") return { ok: false, err: "Only formal studies can be re-opened here." };

    const stagesToClear: ("title_abstract" | "full_text")[] =
      d.targetStage === "title_abstract" ? ["title_abstract", "full_text"] : ["full_text"];

    await tx
      .delete(reviewScreeningVotes)
      .where(
        and(
          eq(reviewScreeningVotes.studyId, study.id),
          eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
          inArray(reviewScreeningVotes.stage, stagesToClear),
        ),
      );

    await tx
      .update(reviewStudies)
      .set({
        screeningStage: d.targetStage,
        finalDecision: "pending",
        readingStatus: d.targetStage === "full_text" ? "full_text_needed" : "not_screened",
        fullTextStatus: d.targetStage === "full_text" ? (study.pdfFileName ? "retrieved" : "sought") : "unknown",
        exclusionCriterionId: null,
        exclusionReason: null,
        updatedAt: new Date(),
      })
      .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    const suffix = d.reason ? ` — ${d.reason.slice(0, 120)}` : "";
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `re-opened ${study.paperCode} to ${d.targetStage.replace("_", "/")} screening${suffix}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );

    return { ok: true, paperCode: study.paperCode };
  });

  if (!res.ok) return { message: res.err };
  refreshScreening(ctx.basePath, review.id);
  return {
    success: `Re-opened ${res.paperCode} to ${d.targetStage === "full_text" ? "full-text" : "title & abstract"} screening`,
  };
}

// ---------------- BULK SCREENING ACTIONS ----------------

const BulkScreenSchema = z.object({
  stage: z.enum(REVIEW_SCREENING_STAGES),
  bulkAction: z.enum(["vote_include", "vote_exclude", "vote_maybe", "ft_sought", "ft_retrieved", "ft_not_retrieved"]),
  criterionId: z.string().max(100),
  reason: z.string().trim().max(500),
});

export async function bulkScreenStudies(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };

  const studyIds = [
    ...new Set(
      formData
        .getAll("studyIds")
        .map((v) => String(v).slice(0, 100))
        .filter(Boolean),
    ),
  ];
  if (studyIds.length === 0) return { message: "Select at least one study first." };
  if (studyIds.length > 100) return { message: "Bulk screening supports up to 100 studies at a time." };

  const parsed = BulkScreenSchema.safeParse({
    stage: String(formData.get("stage") ?? "title_abstract"),
    bulkAction: String(formData.get("bulkAction") ?? ""),
    criterionId: String(formData.get("criterionId") ?? ""),
    reason: String(formData.get("reason") ?? ""),
  });
  if (!parsed.success) return { message: "Choose a valid bulk screening action." };
  const d = parsed.data;

  if (d.bulkAction.startsWith("ft_") && d.stage !== "full_text") {
    return { message: "Full-text retrieval status updates only apply on the Full-text queue." };
  }

  let criterion: { id: string; code: string; description: string } | null = null;
  if (d.criterionId) {
    criterion = await validateExclusionCriterion(review.id, d.criterionId, d.stage);
    if (!criterion) return { message: "Selected exclusion criterion does not belong to this review." };
  }
  if (d.stage === "full_text" && d.bulkAction === "vote_exclude" && !criterion && !d.reason) {
    return { message: "Full-text bulk exclusion requires selecting an exclusion criterion (EC) or reason." };
  }

  const summary = await db.transaction(async (tx) => {
    const studies = await tx
      .select()
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.pool, "formal"),
          eq(reviewStudies.finalDecision, "pending"),
          eq(reviewStudies.screeningStage, d.stage),
          inArray(reviewStudies.id, studyIds),
        ),
      );

    let processed = 0;
    let skipped = studyIds.length - studies.length;
    let conflicts = 0;

    if (d.bulkAction.startsWith("ft_")) {
      const nextStatus =
        d.bulkAction === "ft_retrieved"
          ? ("retrieved" as const)
          : d.bulkAction === "ft_not_retrieved"
            ? ("not_retrieved" as const)
            : ("sought" as const);
      for (const study of studies) {
        await tx
          .update(reviewStudies)
          .set({ fullTextStatus: nextStatus, updatedAt: new Date() })
          .where(
            and(
              eq(reviewStudies.id, study.id),
              eq(reviewStudies.tenantId, ctx.tenant.id),
              eq(reviewStudies.finalDecision, "pending"),
            ),
          );
        processed += 1;
      }
    } else {
      const voteChoice =
        d.bulkAction === "vote_include"
          ? ("include" as const)
          : d.bulkAction === "vote_exclude"
            ? ("exclude" as const)
            : ("maybe" as const);

      for (const study of studies) {
        if (d.stage === "full_text" && study.fullTextStatus === "not_retrieved") {
          skipped += 1;
          continue;
        }
        if (review.screeningMode === "dual_blind") {
          const prior = await tx
            .select({ id: reviewScreeningVotes.id })
            .from(reviewScreeningVotes)
            .where(
              and(
                eq(reviewScreeningVotes.studyId, study.id),
                eq(reviewScreeningVotes.stage, d.stage),
                eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
              ),
            );
          if (prior.length >= 2) {
            skipped += 1;
            continue;
          }
        }

        await tx
          .insert(reviewScreeningVotes)
          .values({
            tenantId: ctx.tenant.id,
            reviewId: review.id,
            studyId: study.id,
            stage: d.stage,
            reviewerId: ctx.user.id,
            vote: voteChoice,
            criterionId: criterion?.id ?? null,
            reason: d.reason || null,
            decidedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [reviewScreeningVotes.studyId, reviewScreeningVotes.stage, reviewScreeningVotes.reviewerId],
            set: {
              vote: voteChoice,
              criterionId: criterion?.id ?? null,
              reason: d.reason || null,
              decidedAt: new Date(),
            },
          });

        const pendingGuard = and(
          eq(reviewStudies.id, study.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.finalDecision, "pending"),
          eq(reviewStudies.screeningStage, d.stage),
        );

        if (review.screeningMode === "single") {
          if (voteChoice === "include") {
            if (d.stage === "title_abstract") {
              await tx
                .update(reviewStudies)
                .set({
                  screeningStage: "full_text",
                  fullTextStatus: study.fullTextStatus === "unknown" ? "sought" : study.fullTextStatus,
                  readingStatus: "full_text_needed",
                  updatedAt: new Date(),
                })
                .where(pendingGuard);
            } else {
              await tx
                .update(reviewStudies)
                .set({
                  finalDecision: "included",
                  fullTextStatus: "retrieved",
                  readingStatus: "included",
                  exclusionCriterionId: null,
                  exclusionReason: null,
                  updatedAt: new Date(),
                })
                .where(pendingGuard);
            }
          } else if (voteChoice === "exclude") {
            await tx
              .update(reviewStudies)
              .set({
                finalDecision: d.stage === "title_abstract" ? "excluded_ta" : "excluded_ft",
                fullTextStatus: d.stage === "full_text" ? "retrieved" : study.fullTextStatus,
                readingStatus: "excluded",
                exclusionCriterionId: criterion?.id ?? null,
                exclusionReason: d.reason || null,
                updatedAt: new Date(),
              })
              .where(pendingGuard);
          }
        } else {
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
            )
            .orderBy(asc(reviewScreeningVotes.decidedAt), asc(reviewScreeningVotes.reviewerId));
          const evalResult = evaluateDualBlindStage(allVotes);
          if (evalResult.status === "conflict") {
            conflicts += 1;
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
                .where(pendingGuard);
            } else {
              await tx
                .update(reviewStudies)
                .set({
                  finalDecision: "included",
                  fullTextStatus: "retrieved",
                  readingStatus: "included",
                  exclusionCriterionId: null,
                  exclusionReason: null,
                  updatedAt: new Date(),
                })
                .where(pendingGuard);
            }
          } else if (evalResult.status === "agreed_exclude") {
            const distinctCriteria = new Set(allVotes.map((v) => v.criterionId || v.reason?.toLowerCase()));
            if (d.stage === "full_text" && distinctCriteria.size > 1) {
              conflicts += 1;
            } else {
              const primaryVote = allVotes.find((v) => v.criterionId) ?? allVotes.find((v) => v.reason) ?? allVotes[0];
              await tx
                .update(reviewStudies)
                .set({
                  finalDecision: d.stage === "title_abstract" ? "excluded_ta" : "excluded_ft",
                  fullTextStatus: d.stage === "full_text" ? "retrieved" : study.fullTextStatus,
                  readingStatus: "excluded",
                  exclusionCriterionId: primaryVote?.criterionId ?? null,
                  exclusionReason: primaryVote?.reason ?? null,
                  updatedAt: new Date(),
                })
                .where(pendingGuard);
            }
          }
        }
        processed += 1;
      }
    }

    if (processed > 0) {
      await tx
        .update(literatureReviews)
        .set({ updatedAt: new Date() })
        .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

      const actDesc = d.bulkAction.startsWith("ft_")
        ? `updated full-text status for ${processed} studies`
        : review.screeningMode === "dual_blind"
          ? `submitted bulk screening votes on ${processed} studies (${d.stage.replace("_", "/")})`
          : `bulk-screened ${processed} studies as ${d.bulkAction.replace("vote_", "")} (${d.stage.replace("_", "/")})`;

      await logActivity(
        {
          tenantId: ctx.tenant.id,
          actorId: ctx.user.id,
          action: actDesc,
          entityType: "review",
          entityId: review.id,
          groupId: review.groupId,
        },
        tx,
      );
    }

    return { processed, skipped, conflicts };
  });

  if (summary.processed === 0) {
    return { message: "No eligible pending studies were updated." };
  }

  refreshScreening(ctx.basePath, review.id);
  const parts = [`Updated ${summary.processed} stud${summary.processed === 1 ? "y" : "ies"}`];
  if (summary.conflicts > 0) parts.push(`${summary.conflicts} conflict${summary.conflicts === 1 ? "" : "s"} flagged`);
  if (summary.skipped > 0) parts.push(`${summary.skipped} skipped`);
  return { success: `${parts.join(" · ")}.` };
}

export async function assignScreening(fd: FormData): Promise<FormState> {
  const {
    ctx,
    access: { review },
  } = await requireReviewAccess(fd, { requireManager: true });
  const reviewerId = String(fd.get("reviewerId") ?? "") || null;
  const studyId = String(fd.get("studyId") ?? "");
  if (reviewerId) {
    const [person] = await db
      .select({ id: users.id })
      .from(groupMembers)
      .innerJoin(users, eq(users.id, groupMembers.userId))
      .innerJoin(
        tenantMemberships,
        and(eq(tenantMemberships.userId, users.id), eq(tenantMemberships.tenantId, ctx.tenant.id)),
      )
      .where(
        and(
          eq(users.id, reviewerId),
          eq(groupMembers.groupId, review.groupId),
          eq(users.disabled, false),
          eq(tenantMemberships.disabled, false),
        ),
      );
    if (!person) return { message: "Choose an active member of this group." };
  }
  const updated = await db
    .update(reviewStudies)
    .set({ assignedReviewerId: reviewerId })
    .where(
      and(
        eq(reviewStudies.tenantId, ctx.tenant.id),
        eq(reviewStudies.reviewId, review.id),
        eq(reviewStudies.id, studyId),
        eq(reviewStudies.pool, "formal"),
        eq(reviewStudies.finalDecision, "pending"),
      ),
    )
    .returning({ code: reviewStudies.paperCode });
  if (!updated.length) return { message: "Select a pending study." };
  refreshScreening(ctx.basePath, review.id);
  return { success: "Assignment updated" };
}
