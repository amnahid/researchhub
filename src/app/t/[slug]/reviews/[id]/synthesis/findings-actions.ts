// =============================================================
// STRUCTURED FINDINGS & IMPACT REVIEW ACTIONS (Release 6)
// Supports one-to-many findings per RQ linked to revisioned
// extraction values / outcomes / studies, plus independent
// per-finding impact confirmation (confirming Finding A leaves
// Finding B needing review).
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  FINDING_SOURCE_STANCES,
  literatureReviews,
  reviewAnswers,
  reviewExtractionFields,
  reviewExtractionValues,
  reviewFindings,
  reviewFindingSources,
  reviewOutcomes,
  reviewQuestions,
  reviewStudies,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { formatExtractionCell } from "@/lib/extraction-templates";
import type { FormState } from "@/lib/form-state";
import { requireReviewAccess } from "@/lib/review-access";

async function loadReview(formData: FormData) {
  return requireReviewAccess(formData, { actionLabel: "modify synthesis findings" });
}

function refreshFindings(basePath: string, reviewId: string) {
  revalidatePath(`${basePath}/reviews/${reviewId}`);
  revalidatePath(`${basePath}/reviews/${reviewId}/studies`);
  revalidatePath(`${basePath}/reviews/${reviewId}/synthesis`);
  revalidatePath(`${basePath}/reviews/${reviewId}/manuscript`);
}

function snapshotExtractionValue(ev: {
  status: "empty" | "extracted" | "nr" | "na";
  value: string | null;
  unit: string | null;
  conditionNote: string | null;
  sourceLocation: string | null;
}): string {
  const formatted = formatExtractionCell(ev);
  if (formatted) return formatted.slice(0, 400);
  if (ev.status === "nr") return "NR (Not reported)";
  if (ev.status === "na") return "NA (Not applicable)";
  return "Empty";
}

function snapshotOutcome(o: { metric: string; value: string; unit: string; conditionNote: string }): string {
  return `${o.metric}: ${o.value}${o.unit ? ` ${o.unit}` : ""}${o.conditionNote ? ` [${o.conditionNote}]` : ""}`.slice(0, 400);
}

const CreateFindingSchema = z.object({
  questionId: z.string().min(1).max(100),
  title: z.string().trim().min(3, "Finding title must be at least 3 characters.").max(200),
  statement: z.string().trim().min(5, "Enter the finding statement.").max(4000),
  conditionsNote: z.string().trim().max(1000),
  qualityConcernsNote: z.string().trim().max(1000),
  confidenceLevel: z.string().trim().max(100),
  confidenceRationale: z.string().trim().max(1000),
  sourceStance: z.enum(FINDING_SOURCE_STANCES),
});

export async function createFinding(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = CreateFindingSchema.safeParse({
    questionId: String(formData.get("questionId") ?? ""),
    title: String(formData.get("title") ?? ""),
    statement: String(formData.get("statement") ?? ""),
    conditionsNote: String(formData.get("conditionsNote") ?? ""),
    qualityConcernsNote: String(formData.get("qualityConcernsNote") ?? ""),
    confidenceLevel: String(formData.get("confidenceLevel") ?? ""),
    confidenceRationale: String(formData.get("confidenceRationale") ?? ""),
    sourceStance: String(formData.get("sourceStance") ?? "supporting"),
  });
  if (!parsed.success) {
    return { message: "Please check the finding details.", errors: z.flattenError(parsed.error).fieldErrors };
  }
  const d = parsed.data;

  const [rq] = await db
    .select({ id: reviewQuestions.id, code: reviewQuestions.code })
    .from(reviewQuestions)
    .where(and(eq(reviewQuestions.id, d.questionId), eq(reviewQuestions.reviewId, review.id)));
  if (!rq) return { message: "Selected research question does not belong to this review." };

  const extValIds = [...new Set(formData.getAll("extractionValueIds").map((v) => String(v).trim()).filter(Boolean))];
  const studyIds = [...new Set(formData.getAll("studyIds").map((v) => String(v).trim()).filter(Boolean))];

  await db.transaction(async (tx) => {
    const [posRow] = await tx
      .select({ maxPos: max(reviewFindings.position) })
      .from(reviewFindings)
      .where(and(eq(reviewFindings.tenantId, ctx.tenant.id), eq(reviewFindings.reviewId, review.id), eq(reviewFindings.questionId, rq.id)));

    const [created] = await tx
      .insert(reviewFindings)
      .values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        questionId: rq.id,
        title: d.title,
        statement: d.statement,
        conditionsNote: d.conditionsNote || null,
        qualityConcernsNote: d.qualityConcernsNote || null,
        confidenceLevel: d.confidenceLevel || null,
        confidenceRationale: d.confidenceRationale || null,
        position: (posRow?.maxPos ?? -1) + 1,
        createdById: ctx.user.id,
      })
      .returning({ id: reviewFindings.id });

    const coveredStudyIds = new Set<string>();
    if (extValIds.length > 0) {
      const evRows = await tx
        .select()
        .from(reviewExtractionValues)
        .where(
          and(
            eq(reviewExtractionValues.tenantId, ctx.tenant.id),
            eq(reviewExtractionValues.reviewId, review.id),
            inArray(reviewExtractionValues.id, extValIds),
          ),
        );
      for (const ev of evRows) {
        coveredStudyIds.add(ev.studyId);
        await tx.insert(reviewFindingSources).values({
          tenantId: ctx.tenant.id,
          reviewId: review.id,
          findingId: created.id,
          studyId: ev.studyId,
          extractionValueId: ev.id,
          citedRevision: ev.revision,
          citedValueSnapshot: snapshotExtractionValue(ev),
          stance: d.sourceStance,
          pdfVersionId: ev.pdfVersionId,
          sourceLocation: ev.sourceLocation,
        });
      }
    }

    const extraStudyIds = studyIds.filter((sid) => !coveredStudyIds.has(sid));
    if (extraStudyIds.length > 0) {
      const validStudies = await tx
        .select({ id: reviewStudies.id })
        .from(reviewStudies)
        .where(
          and(
            eq(reviewStudies.tenantId, ctx.tenant.id),
            eq(reviewStudies.reviewId, review.id),
            inArray(reviewStudies.id, extraStudyIds),
          ),
        );
      for (const st of validStudies) {
        await tx.insert(reviewFindingSources).values({
          tenantId: ctx.tenant.id,
          reviewId: review.id,
          findingId: created.id,
          studyId: st.id,
          stance: d.sourceStance,
        });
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
        action: `added finding "${d.title}" under ${rq.code}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshFindings(ctx.basePath, review.id);
  return { success: `Added finding "${d.title}"` };
}

export async function addFindingSource(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const findingId = String(formData.get("findingId") ?? "").trim();
  const studyId = String(formData.get("studyId") ?? "").trim();
  const extractionValueId = String(formData.get("extractionValueId") ?? "").trim();
  const stanceParsed = z.enum(FINDING_SOURCE_STANCES).safeParse(String(formData.get("stance") ?? "supporting"));
  const note = String(formData.get("note") ?? "").trim().slice(0, 500);
  const stance = stanceParsed.success ? stanceParsed.data : "supporting";

  const [finding] = await db
    .select({ id: reviewFindings.id, title: reviewFindings.title })
    .from(reviewFindings)
    .where(and(eq(reviewFindings.id, findingId), eq(reviewFindings.tenantId, ctx.tenant.id), eq(reviewFindings.reviewId, review.id)));
  if (!finding) return { message: "Finding not found." };

  let targetStudyId = studyId;
  let citedRevision: number | null = null;
  let citedValueSnapshot: string | null = null;
  let pdfVersionId: string | null = null;
  let sourceLocation: string | null = null;
  let resolvedEvId: string | null = null;

  if (extractionValueId) {
    const [ev] = await db
      .select()
      .from(reviewExtractionValues)
      .where(
        and(
          eq(reviewExtractionValues.id, extractionValueId),
          eq(reviewExtractionValues.tenantId, ctx.tenant.id),
          eq(reviewExtractionValues.reviewId, review.id),
        ),
      );
    if (!ev) return { message: "Selected extraction value not found." };
    targetStudyId = ev.studyId;
    resolvedEvId = ev.id;
    citedRevision = ev.revision;
    citedValueSnapshot = snapshotExtractionValue(ev);
    pdfVersionId = ev.pdfVersionId;
    sourceLocation = ev.sourceLocation;
  }

  if (!targetStudyId) return { message: "Choose a study or extraction value to link." };
  const [st] = await db
    .select({ id: reviewStudies.id })
    .from(reviewStudies)
    .where(and(eq(reviewStudies.id, targetStudyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)));
  if (!st) return { message: "Study not found in this review." };

  await db.insert(reviewFindingSources).values({
    tenantId: ctx.tenant.id,
    reviewId: review.id,
    findingId: finding.id,
    studyId: st.id,
    extractionValueId: resolvedEvId,
    citedRevision,
    citedValueSnapshot,
    stance,
    pdfVersionId,
    sourceLocation,
    note: note || null,
  });

  refreshFindings(ctx.basePath, review.id);
  return { success: `Linked source to "${finding.title}"` };
}

export async function removeFindingSource(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const sourceId = String(formData.get("sourceId") ?? "").trim();

  const [deleted] = await db
    .delete(reviewFindingSources)
    .where(
      and(
        eq(reviewFindingSources.id, sourceId),
        eq(reviewFindingSources.tenantId, ctx.tenant.id),
        eq(reviewFindingSources.reviewId, review.id),
      ),
    )
    .returning({ id: reviewFindingSources.id });
  if (!deleted) return { message: "Source link not found." };

  refreshFindings(ctx.basePath, review.id);
  return { success: "Removed source link" };
}

async function syncFindingSourceSnapshots(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  tenantId: string,
  reviewId: string,
  findingId: string,
) {
  const sources = await tx
    .select()
    .from(reviewFindingSources)
    .where(
      and(
        eq(reviewFindingSources.tenantId, tenantId),
        eq(reviewFindingSources.reviewId, reviewId),
        eq(reviewFindingSources.findingId, findingId),
      ),
    );
  for (const src of sources) {
    if (src.extractionValueId) {
      const [ev] = await tx
        .select()
        .from(reviewExtractionValues)
        .where(
          and(
            eq(reviewExtractionValues.id, src.extractionValueId),
            eq(reviewExtractionValues.tenantId, tenantId),
            eq(reviewExtractionValues.reviewId, reviewId),
          ),
        );
      if (ev) {
        await tx
          .update(reviewFindingSources)
          .set({
            citedRevision: ev.revision,
            citedValueSnapshot: snapshotExtractionValue(ev),
            pdfVersionId: ev.pdfVersionId,
            sourceLocation: ev.sourceLocation,
          })
          .where(eq(reviewFindingSources.id, src.id));
      }
    } else if (src.outcomeId) {
      const [out] = await tx
        .select()
        .from(reviewOutcomes)
        .where(and(eq(reviewOutcomes.id, src.outcomeId), eq(reviewOutcomes.reviewId, reviewId)));
      if (out) {
        await tx
          .update(reviewFindingSources)
          .set({
            citedRevision: out.revision,
            citedValueSnapshot: snapshotOutcome(out),
          })
          .where(eq(reviewFindingSources.id, src.id));
      }
    }
  }
}

export async function updateFinding(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const findingId = String(formData.get("findingId") ?? "").trim();
  const title = String(formData.get("title") ?? "").trim();
  const statement = String(formData.get("statement") ?? "").trim();
  const conditionsNote = String(formData.get("conditionsNote") ?? "").trim();
  const qualityConcernsNote = String(formData.get("qualityConcernsNote") ?? "").trim();
  const confidenceLevel = String(formData.get("confidenceLevel") ?? "").trim();
  const confidenceRationale = String(formData.get("confidenceRationale") ?? "").trim();
  const markImpactReviewed = formData.get("markImpactReviewed") === "1";
  const impactReviewNote = String(formData.get("impactReviewNote") ?? "").trim().slice(0, 500);

  if (title.length < 3 || title.length > 200) return { message: "Title must be 3–200 characters." };
  if (statement.length < 5 || statement.length > 4000) return { message: "Statement must be 5–4,000 characters." };

  const updated = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(reviewFindings)
      .where(
        and(eq(reviewFindings.id, findingId), eq(reviewFindings.tenantId, ctx.tenant.id), eq(reviewFindings.reviewId, review.id)),
      );
    if (!existing) return null;
    const now = new Date();
    await tx
      .update(reviewFindings)
      .set({
        title,
        statement,
        conditionsNote: conditionsNote || null,
        qualityConcernsNote: qualityConcernsNote || null,
        confidenceLevel: confidenceLevel || null,
        confidenceRationale: confidenceRationale || null,
        revision: existing.revision + 1,
        updatedAt: now,
        ...(markImpactReviewed
          ? {
              impactStatus: "current" as const,
              impactReviewedById: ctx.user.id,
              impactReviewedAt: now,
              impactReviewNote: impactReviewNote || "Revised after upstream change",
            }
          : {}),
      })
      .where(eq(reviewFindings.id, existing.id));

    if (markImpactReviewed) {
      await syncFindingSourceSnapshots(tx, ctx.tenant.id, review.id, existing.id);
    }

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: markImpactReviewed
          ? `revised and cleared impact review for finding "${title}"`
          : `updated finding "${title}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return existing;
  });

  if (!updated) return { message: "Finding not found." };
  refreshFindings(ctx.basePath, review.id);
  return { success: markImpactReviewed ? `Revised and confirmed "${title}"` : `Updated finding "${title}"` };
}

/**
 * Confirms ONLY the specified finding after an upstream change.
 * Intentionally leaves any other finding citing the same amended value untouched
 * in `needs_review` status until reviewed independently.
 */
export async function confirmFindingImpact(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const findingId = String(formData.get("findingId") ?? "").trim();
  const note = String(formData.get("impactReviewNote") ?? "").trim().slice(0, 500);

  const confirmed = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: reviewFindings.id, title: reviewFindings.title })
      .from(reviewFindings)
      .where(
        and(eq(reviewFindings.id, findingId), eq(reviewFindings.tenantId, ctx.tenant.id), eq(reviewFindings.reviewId, review.id)),
      );
    if (!existing) return null;

    const now = new Date();
    await tx
      .update(reviewFindings)
      .set({
        impactStatus: "current",
        impactReviewedById: ctx.user.id,
        impactReviewedAt: now,
        impactReviewNote: note || "Confirmed still holds after upstream change",
        updatedAt: now,
      })
      .where(eq(reviewFindings.id, existing.id));

    await syncFindingSourceSnapshots(tx, ctx.tenant.id, review.id, existing.id);

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `confirmed finding "${existing.title}" after impact review`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return existing;
  });

  if (!confirmed) return { message: "Finding not found." };
  refreshFindings(ctx.basePath, review.id);
  return { success: `Confirmed "${confirmed.title}" — impact review cleared for this finding` };
}

export async function confirmAnswerImpact(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const questionId = String(formData.get("questionId") ?? "").trim();

  const [updated] = await db
    .update(reviewAnswers)
    .set({
      impactStatus: "current",
      impactReviewedById: ctx.user.id,
      impactReviewedAt: new Date(),
    })
    .where(and(eq(reviewAnswers.reviewId, review.id), eq(reviewAnswers.questionId, questionId)))
    .returning({ id: reviewAnswers.id });
  if (!updated) return { message: "Overall RQ answer not found." };

  await logActivity({
    tenantId: ctx.tenant.id,
    actorId: ctx.user.id,
    action: "confirmed overall RQ answer after impact review",
    entityType: "review",
    entityId: review.id,
    groupId: review.groupId,
  });

  refreshFindings(ctx.basePath, review.id);
  return { success: "Confirmed overall RQ answer" };
}

export async function deleteFinding(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const findingId = String(formData.get("findingId") ?? "").trim();

  const [deleted] = await db
    .delete(reviewFindings)
    .where(
      and(eq(reviewFindings.id, findingId), eq(reviewFindings.tenantId, ctx.tenant.id), eq(reviewFindings.reviewId, review.id)),
    )
    .returning({ title: reviewFindings.title });
  if (!deleted) return { message: "Finding not found." };

  // Keep field import reference valid (used for type inference)
  void reviewExtractionFields;
  refreshFindings(ctx.basePath, review.id);
  return { success: `Removed finding "${deleted.title}"` };
}
