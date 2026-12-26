// =============================================================
// REVIEW DETAIL ACTIONS — topic evaluation, PICOC/PCC scope,
// RQs, checklists, supervisor approval, protocol lock & change log,
// criteria, and one-click linked SLR project generation.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  REVIEW_CRITERION_KINDS,
  REVIEW_FRAMEWORKS,
  REVIEW_PHASES,
  REVIEW_SCREENING_MODES,
  REVIEW_TITLE_STYLES,
  groupMembers,
  literatureReviews,
  milestones,
  projectMembers,
  projects,
  reviewChecklists,
  reviewCriteria,
  reviewProtocolChanges,
  reviewQuestions,
  reviewStudies,
  tasks,
  tenantMemberships,
  users,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import type { FormState } from "@/lib/form-state";
import { notify } from "@/lib/notify";
import { requireReviewAccess } from "@/lib/review-access";
import { FORMAL_POST_LOCK_PHASES, SLR_PROJECT_MILESTONES } from "@/lib/review-templates";
import { denyAccess } from "@/lib/security-log";

async function loadReview(formData: FormData, opts?: { requireManager?: boolean }) {
  return requireReviewAccess(formData, {
    requireManager: opts?.requireManager,
    actionLabel: opts?.requireManager ? "manage review" : "modify review",
  });
}

function refreshReview(basePath: string, reviewId: string, groupId?: string) {
  revalidatePath(`${basePath}/reviews`);
  revalidatePath(`${basePath}/reviews/${reviewId}`);
  revalidatePath(`${basePath}/reviews/${reviewId}/protocol`);
  revalidatePath(`${basePath}/reviews/${reviewId}/searches`);
  revalidatePath(`${basePath}/reviews/${reviewId}/screening`);
  if (groupId) revalidatePath(`${basePath}/groups/${groupId}`);
}

const optText = (max: number) => z.string().trim().max(max, `Keep under ${max} characters`);

// ---------------- TOPIC EVALUATION (§1–2) ----------------

const TopicEvalSchema = z.object({
  importance: optText(600),
  researchability: optText(600),
  feasibility: optText(600),
  scope: optText(600),
  contributionFit: optText(600),
  interest: optText(600),
  workloadNote: optText(600),
  grandmaTechnical: optText(600),
  grandmaPlain: optText(600),
  newspaperNeed: optText(600),
  newspaperStakeholders: optText(600),
  citationSummary: optText(1000),
});

export async function saveTopicAssessment(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const raw = {
    importance: String(formData.get("importance") ?? ""),
    researchability: String(formData.get("researchability") ?? ""),
    feasibility: String(formData.get("feasibility") ?? ""),
    scope: String(formData.get("scope") ?? ""),
    contributionFit: String(formData.get("contributionFit") ?? ""),
    interest: String(formData.get("interest") ?? ""),
    workloadNote: String(formData.get("workloadNote") ?? ""),
    grandmaTechnical: String(formData.get("grandmaTechnical") ?? ""),
    grandmaPlain: String(formData.get("grandmaPlain") ?? ""),
    newspaperNeed: String(formData.get("newspaperNeed") ?? ""),
    newspaperStakeholders: String(formData.get("newspaperStakeholders") ?? ""),
    citationSummary: String(formData.get("citationSummary") ?? ""),
  };
  const parsed = TopicEvalSchema.safeParse(raw);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values: raw };

  const debateSignals = formData
    .getAll("debateSignals")
    .map((v) => String(v).slice(0, 60))
    .filter(Boolean)
    .slice(0, 20);

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        topicEvaluation: { ...parsed.data, debateSignals },
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated topic assessment for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: "Topic assessment saved" };
}

// ---------------- SCOPE, FRAMEWORK & CONTRIBUTION (§3–6) ----------------

const ScopeSchema = z.object({
  topic: z.string().trim().min(5, "Describe the topic (at least 5 characters)").max(500),
  title: z.string().trim().min(3, "Title must be at least 3 characters").max(200),
  titleStyle: z.enum(REVIEW_TITLE_STYLES),
  researchArea: z.string().max(60),
  frameworkType: z.enum(REVIEW_FRAMEWORKS),
  population: optText(600),
  intervention: optText(600),
  comparison: optText(600),
  outcome: optText(600),
  context: optText(600),
  concept: optText(600),
  customNotes: optText(1000),
  studyDesign: optText(400),
  timePeriod: optText(200),
  objective: optText(1000),
  intendedContribution: optText(1000),
  changeRationale: optText(500),
});

export async function saveScopeAndFramework(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const raw = {
    topic: String(formData.get("topic") ?? ""),
    title: String(formData.get("title") ?? ""),
    titleStyle: String(formData.get("titleStyle") ?? review.titleStyle),
    researchArea: String(formData.get("researchArea") ?? ""),
    frameworkType: String(formData.get("frameworkType") ?? review.frameworkType),
    population: String(formData.get("population") ?? ""),
    intervention: String(formData.get("intervention") ?? ""),
    comparison: String(formData.get("comparison") ?? ""),
    outcome: String(formData.get("outcome") ?? ""),
    context: String(formData.get("context") ?? ""),
    concept: String(formData.get("concept") ?? ""),
    customNotes: String(formData.get("customNotes") ?? ""),
    studyDesign: String(formData.get("studyDesign") ?? ""),
    timePeriod: String(formData.get("timePeriod") ?? ""),
    objective: String(formData.get("objective") ?? ""),
    intendedContribution: String(formData.get("intendedContribution") ?? ""),
    changeRationale: String(formData.get("changeRationale") ?? ""),
  };
  const parsed = ScopeSchema.safeParse(raw);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values: raw };
  const d = parsed.data;

  if (d.researchArea && d.researchArea !== review.researchArea && !ctx.tenant.researchAreas.includes(d.researchArea)) {
    return { errors: { researchArea: ["Choose a research area from the list"] }, values: raw };
  }

  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!d.changeRationale) {
      return {
        errors: { changeRationale: ["The protocol is locked — explain why you are changing scope or framework."] },
        values: raw,
      };
    }
  }

  const contributionTypes = formData
    .getAll("contributionTypes")
    .map((v) => String(v).slice(0, 60))
    .filter(Boolean)
    .slice(0, 12);

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        topic: d.topic,
        title: d.title,
        titleStyle: d.titleStyle,
        researchArea: d.researchArea || null,
        frameworkType: d.frameworkType,
        frameworkData: {
          population: d.population,
          intervention: d.intervention,
          comparison: d.comparison,
          outcome: d.outcome,
          context: d.context,
          concept: d.concept,
          customNotes: d.customNotes,
          studyDesign: d.studyDesign,
          timePeriod: d.timePeriod,
        },
        objective: d.objective || null,
        intendedContribution: d.intendedContribution || null,
        contributionTypes,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Scope & framework",
        whatChanged: `Updated scope, ${d.frameworkType.toUpperCase()} framework, objective, or contribution statement`,
        rationale: d.changeRationale,
        changedById: ctx.user.id,
      });
    }

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated scope and framework for review ${d.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id, review.groupId);
  return { success: review.protocolLockedAt ? "Scope saved and amendment logged" : "Scope & framework saved" };
}

// ---------------- RESEARCH QUESTIONS (§5) ----------------

const RqSchema = z.object({
  code: z.string().trim().max(20),
  question: z.string().trim().min(5, "Enter a research question (at least 5 characters)").max(500),
  changeRationale: optText(500),
});

export async function addResearchQuestion(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const raw = {
    code: String(formData.get("code") ?? ""),
    question: String(formData.get("question") ?? ""),
    changeRationale: String(formData.get("changeRationale") ?? ""),
  };
  const parsed = RqSchema.safeParse(raw);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values: raw };
  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!parsed.data.changeRationale) {
      return {
        errors: { changeRationale: ["The protocol is locked — provide a rationale for adding a research question."] },
        values: raw,
      };
    }
  }

  const [{ maxPos }] = await db
    .select({ maxPos: sql<number>`coalesce(max(${reviewQuestions.position}), -1)` })
    .from(reviewQuestions)
    .where(eq(reviewQuestions.reviewId, review.id));
  const nextPos = Number(maxPos) + 1;
  const code = parsed.data.code || `RQ${nextPos + 1}`;

  await db.transaction(async (tx) => {
    await tx.insert(reviewQuestions).values({
      reviewId: review.id,
      code,
      question: parsed.data.question,
      position: nextPos,
    });
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Research questions",
        whatChanged: `Added ${code}: ${parsed.data.question}`,
        rationale: parsed.data.changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `added research question ${code} to ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: `Added ${code}` };
}

export async function deleteResearchQuestion(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const questionId = String(formData.get("questionId") ?? "");
  const changeRationale = String(formData.get("changeRationale") ?? "").trim().slice(0, 500);

  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!changeRationale) {
      return { message: "The protocol is locked — provide a rationale before removing a research question." };
    }
  }

  const [existing] = await db
    .select()
    .from(reviewQuestions)
    .where(and(eq(reviewQuestions.id, questionId), eq(reviewQuestions.reviewId, review.id)));
  if (!existing) return { message: "Research question not found." };

  if (review.protocolLockedAt) {
    const [rqCount] = await db
      .select({ n: count() })
      .from(reviewQuestions)
      .where(eq(reviewQuestions.reviewId, review.id));
    if (rqCount.n <= 1) {
      return { message: "A locked protocol must keep at least 1 research question." };
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(reviewQuestions)
      .where(and(eq(reviewQuestions.id, existing.id), eq(reviewQuestions.reviewId, review.id)));

    // Clean up dangling RQ references in review_studies.rq_ids JSON arrays
    const taggedStudies = await tx
      .select({ id: reviewStudies.id, rqIds: reviewStudies.rqIds })
      .from(reviewStudies)
      .where(and(eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
    for (const st of taggedStudies) {
      if (st.rqIds.includes(existing.id)) {
        await tx
          .update(reviewStudies)
          .set({ rqIds: st.rqIds.filter((id) => id !== existing.id), updatedAt: new Date() })
          .where(and(eq(reviewStudies.id, st.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
      }
    }

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Research questions",
        whatChanged: `Removed ${existing.code}: ${existing.question}`,
        rationale: changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `removed research question ${existing.code} from ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: `Removed ${existing.code}` };
}

// ---------------- CHECKLISTS (§31 & §32) ----------------

export async function toggleChecklistItem(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const itemId = String(formData.get("itemId") ?? "");

  const [item] = await db
    .select()
    .from(reviewChecklists)
    .where(and(eq(reviewChecklists.id, itemId), eq(reviewChecklists.reviewId, review.id)));
  if (!item) return { message: "Checklist item not found." };

  const nextDone = !item.done;
  await db
    .update(reviewChecklists)
    .set({ done: nextDone, updatedById: ctx.user.id, updatedAt: new Date() })
    .where(and(eq(reviewChecklists.id, item.id), eq(reviewChecklists.reviewId, review.id)));

  refreshReview(ctx.basePath, review.id);
  return { success: nextDone ? "Item checked" : "Item unchecked" };
}

// ---------------- TOPIC APPROVAL & PHASE (MANAGERS ONLY) ----------------

export async function approveTopic(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        topicApprovedById: ctx.user.id,
        topicApprovedAt: new Date(),
        phase: review.phase === "exploratory" ? "protocol_draft" : review.phase,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    await notify(
      {
        tenantId: ctx.tenant.id,
        tenantName: ctx.tenant.name,
        userIds: [review.createdById],
        message: `${ctx.user.name} approved the topic for "${review.title}"`,
        link: `${ctx.basePath}/reviews/${review.id}`,
        actorId: ctx.user.id,
        kind: "status",
      },
      tx,
    );

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `approved topic for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: "Topic approved" };
}

export async function revokeTopicApproval(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;
  if (review.protocolLockedAt) {
    return { message: "Cannot revoke topic approval after the formal protocol has been locked." };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        topicApprovedById: null,
        topicApprovedAt: null,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `revoked topic approval for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: "Topic approval revoked" };
}

export async function updateReviewPhase(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;
  const nextPhaseRaw = String(formData.get("phase") ?? "");
  const parsed = z.enum(REVIEW_PHASES).safeParse(nextPhaseRaw);
  if (!parsed.success) return { message: "Choose a valid phase." };
  const nextPhase = parsed.data;

  if (FORMAL_POST_LOCK_PHASES.includes(nextPhase) && !review.protocolLockedAt) {
    return { message: "Lock the formal protocol before moving to searching, screening, or later phases." };
  }
  if (nextPhase === "protocol_locked" && !review.protocolLockedAt) {
    return { message: "Use the “Lock protocol” button on the Protocol & Criteria page to lock it." };
  }
  if (review.protocolLockedAt && (nextPhase === "exploratory" || nextPhase === "protocol_draft")) {
    return { message: "Cannot move a locked review back to exploratory or draft protocol phase." };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({ phase: nextPhase, updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `moved review ${review.title} to ${nextPhase.replace(/_/g, " ")}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: "Phase updated" };
}

// ---------------- CREATE LINKED SLR PROJECT (MANAGERS ONLY) ----------------

export async function createLinkedSlrProject(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review, group } = access;
  if (review.projectId) return { message: "This review is already linked to a project." };

  const activeGroupMembers = await db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .innerJoin(
      tenantMemberships,
      and(
        eq(tenantMemberships.tenantId, ctx.tenant.id),
        eq(tenantMemberships.userId, groupMembers.userId),
        eq(tenantMemberships.disabled, false),
      ),
    )
    .innerJoin(users, and(eq(groupMembers.userId, users.id), eq(users.disabled, false)))
    .where(eq(groupMembers.groupId, group.id));

  const memberIds = [...new Set([group.supervisorId, ctx.user.id, ...activeGroupMembers.map((m) => m.userId)])];

  const linked = await db.transaction(async (tx) => {
    const [fresh] = await tx
      .select({ projectId: literatureReviews.projectId })
      .from(literatureReviews)
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (!fresh || fresh.projectId) return false;

    const [project] = await tx
      .insert(projects)
      .values({
        tenantId: ctx.tenant.id,
        groupId: group.id,
        title: `SLR: ${review.title}`.slice(0, 150),
        description: `Linked project for systematic literature review: ${review.topic}`.slice(0, 2000),
        status: "active",
        researchArea: review.researchArea,
        startDate: new Date(),
        createdById: ctx.user.id,
      })
      .returning({ id: projects.id });

    const [updated] = await tx
      .update(literatureReviews)
      .set({ projectId: project.id, updatedAt: new Date() })
      .where(
        and(
          eq(literatureReviews.id, review.id),
          eq(literatureReviews.tenantId, ctx.tenant.id),
          isNull(literatureReviews.projectId),
        ),
      )
      .returning({ id: literatureReviews.id });

    if (!updated) {
      await tx.delete(projects).where(eq(projects.id, project.id));
      return false;
    }

    await tx.insert(projectMembers).values(memberIds.map((userId) => ({ projectId: project.id, userId })));

    let taskPos = 0;
    for (const msTemplate of SLR_PROJECT_MILESTONES) {
      const [ms] = await tx
        .insert(milestones)
        .values({ projectId: project.id, title: msTemplate.title })
        .returning({ id: milestones.id });
      await tx.insert(tasks).values(
        msTemplate.tasks.map((title) => ({
          projectId: project.id,
          milestoneId: ms.id,
          title,
          status: "todo" as const,
          priority: "medium" as const,
          createdById: ctx.user.id,
          position: taskPos++,
        })),
      );
    }

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `created linked SLR project for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: group.id,
        projectId: project.id,
      },
      tx,
    );
    return true;
  });

  if (!linked) return { message: "This review is already linked to a project." };

  refreshReview(ctx.basePath, review.id, group.id);
  revalidatePath(`${ctx.basePath}/projects`);
  return { success: "Linked SLR project created with 5 milestones" };
}

// ---------------- PROTOCOL DETAILS, CRITERIA & LOCK (§18–22) ----------------

const ProtocolDetailsSchema = z.object({
  screeningMode: z.enum(REVIEW_SCREENING_MODES),
  registryName: optText(100),
  registryUrl: z.union([
    z.url({ protocol: /^https?$/, error: "Enter a full URL starting with https://" }).max(500),
    z.literal(""),
  ]),
  searchStrategyNotes: optText(2000),
  qualityPlan: optText(2000),
  synthesisPlan: optText(2000),
  changeRationale: optText(500),
});

export async function saveProtocolDetails(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const raw = {
    screeningMode: String(formData.get("screeningMode") ?? review.screeningMode),
    registryName: String(formData.get("registryName") ?? ""),
    registryUrl: String(formData.get("registryUrl") ?? "").trim(),
    searchStrategyNotes: String(formData.get("searchStrategyNotes") ?? ""),
    qualityPlan: String(formData.get("qualityPlan") ?? ""),
    synthesisPlan: String(formData.get("synthesisPlan") ?? ""),
    changeRationale: String(formData.get("changeRationale") ?? ""),
  };
  const parsed = ProtocolDetailsSchema.safeParse(raw);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values: raw };
  const d = parsed.data;

  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!d.changeRationale) {
      return {
        errors: { changeRationale: ["The protocol is locked — explain why you are amending it."] },
        values: raw,
      };
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        screeningMode: d.screeningMode,
        registryName: d.registryName || null,
        registryUrl: d.registryUrl || null,
        searchStrategyNotes: d.searchStrategyNotes || null,
        qualityPlan: d.qualityPlan || null,
        synthesisPlan: d.synthesisPlan || null,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Protocol details",
        whatChanged: "Updated screening mode, registry, search strategy, quality plan, or synthesis plan",
        rationale: d.changeRationale,
        changedById: ctx.user.id,
      });
    }

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated protocol details for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: review.protocolLockedAt ? "Protocol amended and logged" : "Protocol details saved" };
}

const CriterionSchema = z.object({
  kind: z.enum(REVIEW_CRITERION_KINDS),
  code: z.string().trim().max(20),
  description: z.string().trim().min(3, "Describe the criterion (at least 3 characters)").max(500),
  changeRationale: optText(500),
});

export async function addCriterion(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const raw = {
    kind: String(formData.get("kind") ?? "inclusion"),
    code: String(formData.get("code") ?? ""),
    description: String(formData.get("description") ?? ""),
    changeRationale: String(formData.get("changeRationale") ?? ""),
  };
  const parsed = CriterionSchema.safeParse(raw);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values: raw };
  const d = parsed.data;

  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!d.changeRationale) {
      return {
        errors: { changeRationale: ["The protocol is locked — explain why this criterion is being added."] },
        values: raw,
      };
    }
  }

  const existing = await db
    .select({ code: reviewCriteria.code, position: reviewCriteria.position })
    .from(reviewCriteria)
    .where(and(eq(reviewCriteria.reviewId, review.id), eq(reviewCriteria.kind, d.kind)))
    .orderBy(asc(reviewCriteria.position));
  const nextPos = existing.length > 0 ? Math.max(...existing.map((e) => e.position)) + 1 : 0;
  const prefix = d.kind === "inclusion" ? "IC" : "EC";
  const code = d.code || `${prefix}${nextPos + 1}`;

  await db.transaction(async (tx) => {
    await tx.insert(reviewCriteria).values({
      reviewId: review.id,
      kind: d.kind,
      code,
      description: d.description,
      position: nextPos,
    });
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: d.kind === "inclusion" ? "Inclusion criteria" : "Exclusion criteria",
        whatChanged: `Added ${code}: ${d.description}`,
        rationale: d.changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `added ${d.kind} criterion ${code} to ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: `Added ${code}` };
}

export async function deleteCriterion(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const criterionId = String(formData.get("criterionId") ?? "");
  const changeRationale = String(formData.get("changeRationale") ?? "").trim().slice(0, 500);

  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!changeRationale) {
      return { message: "The protocol is locked — provide a rationale before deleting a criterion." };
    }
  }

  const [existing] = await db
    .select()
    .from(reviewCriteria)
    .where(and(eq(reviewCriteria.id, criterionId), eq(reviewCriteria.reviewId, review.id)));
  if (!existing) return { message: "Criterion not found." };

  if (review.protocolLockedAt && existing.kind === "inclusion") {
    const [icCount] = await db
      .select({ n: count() })
      .from(reviewCriteria)
      .where(and(eq(reviewCriteria.reviewId, review.id), eq(reviewCriteria.kind, "inclusion")));
    if (icCount.n <= 1) {
      return { message: "A locked protocol must keep at least 1 inclusion criterion." };
    }
  }

  if (existing.kind === "exclusion") {
    const [usedCount] = await db
      .select({ n: count() })
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.exclusionCriterionId, existing.id),
        ),
      );
    if (usedCount.n > 0) {
      return {
        message: `Cannot remove ${existing.code} because ${usedCount.n} excluded stud${usedCount.n === 1 ? "y cites" : "ies cite"} it in PRISMA reporting.`,
      };
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(reviewCriteria)
      .where(and(eq(reviewCriteria.id, existing.id), eq(reviewCriteria.reviewId, review.id)));
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: existing.kind === "inclusion" ? "Inclusion criteria" : "Exclusion criteria",
        whatChanged: `Removed ${existing.code}: ${existing.description}`,
        rationale: changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `removed ${existing.kind} criterion ${existing.code} from ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: `Removed ${existing.code}` };
}

export async function lockProtocol(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;
  if (review.protocolLockedAt) return { message: "This protocol is already locked." };

  const [[rqCount], [icCount]] = await Promise.all([
    db.select({ n: count() }).from(reviewQuestions).where(eq(reviewQuestions.reviewId, review.id)),
    db
      .select({ n: count() })
      .from(reviewCriteria)
      .where(and(eq(reviewCriteria.reviewId, review.id), eq(reviewCriteria.kind, "inclusion"))),
  ]);

  if (rqCount.n < 1 || icCount.n < 1) {
    return {
      message: "Before locking, add at least 1 research question (RQ) and at least 1 inclusion criterion (IC).",
    };
  }

  const nextPhase =
    review.phase === "exploratory" || review.phase === "protocol_draft" ? "protocol_locked" : review.phase;

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        protocolLockedAt: new Date(),
        protocolLockedById: ctx.user.id,
        phase: nextPhase,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    await tx.insert(reviewProtocolChanges).values({
      reviewId: review.id,
      section: "Protocol",
      whatChanged: `Protocol locked (${rqCount.n} RQ${rqCount.n === 1 ? "" : "s"}, ${icCount.n} IC${icCount.n === 1 ? "" : "s"})`,
      rationale: "Initial formal protocol lock before systematic searching and screening.",
      changedById: ctx.user.id,
    });

    await notify(
      {
        tenantId: ctx.tenant.id,
        tenantName: ctx.tenant.name,
        userIds: [review.createdById],
        message: `${ctx.user.name} locked the formal protocol for "${review.title}"`,
        link: `${ctx.basePath}/reviews/${review.id}/protocol`,
        actorId: ctx.user.id,
        kind: "status",
      },
      tx,
    );

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `locked protocol for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: "Protocol locked — future edits require a logged rationale" };
}
