import { DraftForm } from "./draft";
import { Dashboard } from "./dashboard";
// =============================================================
// REVIEW OVERVIEW & TOPIC WORKBENCH (/t/[slug]/reviews/[id])
// Part I (§1–6) + Part VII (§31–32) checklists + supervisor tools.
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { asc, eq, getTableColumns, count } from "drizzle-orm";
import { db } from "@/db";
import { REVIEW_PHASES, projects, reviewChecklists, reviewObjectives, reviewStudies, reviewQuestions, users } from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { getTenantReviewAccess } from "@/lib/reviews";
import { FORMAL_POST_LOCK_PHASES, REVIEW_PHASE_META, nextSequenceCode, resolveReviewFeatures } from "@/lib/review-templates";
import { ActionForm } from "@/components/action-form";
import { CommentThread } from "@/components/comments/comment-thread";
import { ConfirmButton } from "@/components/confirm-button";
import { SubmitButton } from "@/components/submit-button";
import { Button, Card, EmptyState, ProgressBar, cn } from "@/components/ui";
import { deleteReview } from "../actions";
import {
  approveTopic,
  createLinkedSlrProject,
  deleteResearchObjective,
  deleteResearchQuestion,
  revokeTopicApproval,
  toggleChecklistItem,
  saveChecklistNote,
  updateReviewPhase,
} from "./actions";
import { ReviewFeaturesConfig } from "./feature-config";
import { ReviewHeader } from "./review-header";
import { AddResearchObjectiveForm, AddResearchQuestionForm, ScopeFrameworkForm, TopicAssessmentForm } from "./topic-workbench";

export const metadata = { title: "Systematic review" };

export default async function ReviewPage(props: PageProps<"/t/[slug]/reviews/[id]">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canManage, canContribute } = access;
  const features = resolveReviewFeatures(review.enabledFeatures);
  const isLocked = !!review.protocolLockedAt;
  const canEditProtocol = isLocked ? canManage : canContribute;

  const [ros, rqs, checklistItems, [linkedProject], [approver], [locker]] = await Promise.all([
    db
      .select()
      .from(reviewObjectives)
      .where(eq(reviewObjectives.reviewId, review.id))
      .orderBy(asc(reviewObjectives.position), asc(reviewObjectives.createdAt)),
    db
      .select()
      .from(reviewQuestions)
      .where(eq(reviewQuestions.reviewId, review.id))
      .orderBy(asc(reviewQuestions.position), asc(reviewQuestions.createdAt)),
    db
      .select({ ...getTableColumns(reviewChecklists), author: users.name })
      .from(reviewChecklists)
      .leftJoin(users, eq(reviewChecklists.updatedById, users.id))
      .where(eq(reviewChecklists.reviewId, review.id))
      .orderBy(asc(reviewChecklists.position)),
    review.projectId
      ? db.select({ id: projects.id, title: projects.title }).from(projects).where(eq(projects.id, review.projectId))
      : Promise.resolve([]),
    review.topicApprovedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.topicApprovedById))
      : Promise.resolve([]),
    review.protocolLockedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.protocolLockedById))
      : Promise.resolve([]),
  ]);

  const [impact] = await db
    .select({ n: count(), pdf: count(reviewStudies.pdfFilePath) })
    .from(reviewStudies)
    .where(eq(reviewStudies.reviewId, review.id));
  const prelimItems = checklistItems.filter((i) => i.kind === "preliminary");
  const topicItems = checklistItems.filter((i) => i.kind === "topic_selection");
  const prelimDone = prelimItems.filter((i) => i.done).length;
  const topicDone = topicItems.filter((i) => i.done).length;
  const nextRoCode = nextSequenceCode("RO", ros);
  const nextRqCode = nextSequenceCode("RQ", rqs);

  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={linkedProject ?? null}
        approverName={approver?.name ?? null}
        lockerName={locker?.name ?? null}
        activeTab="topic"
      />

      <div className="space-y-6">
        <Dashboard review={review} userId={ctx.user.id} canManage={canManage} canContribute={canContribute} questions={rqs.length} />
        {/* ---------- Supervisor actions & project link ---------- */}
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 id="workflow" className="font-semibold text-slate-900">Supervisor sign-off &amp; workflow</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Keep exploratory reading separate from formal systematic-review inclusion.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canManage ? (
                <>
                  {review.topicApprovedAt ? (
                    !isLocked ? (
                      <ActionForm action={revokeTopicApproval} success="Topic approval revoked">
                        <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                        <input type="hidden" name="reviewId" value={review.id} />
                        <SubmitButton variant="secondary" className="px-3 py-1.5 text-xs">
                          Revoke topic approval
                        </SubmitButton>
                      </ActionForm>
                    ) : (
                      <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
                        Topic approved (locked)
                      </span>
                    )
                  ) : (
                    <ActionForm action={approveTopic} success="Topic approved">
                      <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                      <input type="hidden" name="reviewId" value={review.id} />
                      <SubmitButton className="px-3 py-1.5 text-xs" pendingText="Approving...">
                        Approve topic
                      </SubmitButton>
                    </ActionForm>
                  )}

                  {!linkedProject && (
                    <ActionForm action={createLinkedSlrProject} success="Linked SLR project created">
                      <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                      <input type="hidden" name="reviewId" value={review.id} />
                      <SubmitButton variant="secondary" className="px-3 py-1.5 text-xs" pendingText="Creating...">
                        Create linked SLR project
                      </SubmitButton>
                    </ActionForm>
                  )}

                  <ActionForm action={updateReviewPhase} success="Phase updated" className="flex items-center gap-2">
                    <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                    <input type="hidden" name="reviewId" value={review.id} />
                    <label htmlFor="phase-select" className="sr-only">
                      Review phase
                    </label>
                    <select
                      key={review.phase}
                      id="phase-select"
                      name="phase"
                      defaultValue={review.phase}
                      className="rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900 shadow-xs"
                    >
                      {REVIEW_PHASES.map((p) => (
                        <option
                          key={p}
                          value={p}
                          disabled={
                            (!isLocked && (p === "protocol_locked" || FORMAL_POST_LOCK_PHASES.includes(p))) ||
                            (isLocked && (p === "exploratory" || p === "protocol_draft"))
                          }
                        >
                          {REVIEW_PHASE_META[p].label}
                        </option>
                      ))}
                    </select>
                    <SubmitButton variant="secondary" className="px-3 py-1.5 text-xs">
                      Set phase
                    </SubmitButton>
                  </ActionForm>
                </>
              ) : (
                <span className="text-xs text-slate-500">
                  {review.topicApprovedAt ? "Topic approved by supervisor." : "Waiting for supervisor topic approval."}
                </span>
              )}
              {linkedProject && (
                <Link
                  href={`${ctx.basePath}/projects/${linkedProject.id}`}
                  className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-indigo-600 hover:bg-slate-50"
                >
                  Open linked project →
                </Link>
              )}
            </div>
          </div>

          {canManage && (
            <ReviewFeaturesConfig
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              initialFeatures={features}
            />
          )}
        </Card>

        {/* ---------- Topic balance + Three exploratory tests (when Topic Coaching enabled) ---------- */}
        <div id="topic">{canContribute && features.topicCoaching && <TopicAssessmentForm tenantSlug={ctx.tenant.slug} review={review} />}</div>

        {/* ---------- PICOC / PCC scope, contribution & working title ---------- */}
        <Card>
          <h2 className="font-semibold text-slate-900">Scope, framework &amp; objective</h2>
          <p className="mt-1 mb-4 text-xs text-slate-500">
            Define your problem, PICOC/PCC scope, review objective, and intended contribution.
          </p>
          {canEditProtocol ? (
            <ScopeFrameworkForm
              tenantSlug={ctx.tenant.slug}
              review={review}
              areas={ctx.tenant.researchAreas}
              showTopicCoaching={features.topicCoaching}
            />
          ) : (
            <div className="space-y-2 text-sm text-slate-700">
              <p>
                <strong>Topic:</strong> {review.topic}
              </p>
              {review.objective && (
                <p>
                  <strong>Objective:</strong> {review.objective}
                </p>
              )}
              {isLocked && (
                <p className="text-xs text-slate-500">
                  Protocol is locked — only review managers can submit formal scope amendments.
                </p>
              )}
            </div>
          )}
        </Card>

        {/* ---------- Research objectives ---------- */}
        <Card>
          <h2 id="objectives" className="font-semibold text-slate-900">Research objectives ({ros.length})</h2>
          <p className="mt-1 text-xs text-slate-500">
            Break down your overall review objective into specific, verifiable objectives (§5). Codes auto-increment as RO1, RO2, …
          </p>
          {ros.length === 0 ? (
            <div className="my-4">
              <EmptyState>No research objectives yet. Add specific ROs to pair with your research questions.</EmptyState>
            </div>
          ) : (
            <ul className="my-3 divide-y divide-slate-100" aria-label="Research objectives">
              {ros.map((ro) => (
                <li key={ro.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1 text-sm">
                    <span className="mr-2 inline-flex rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-semibold text-indigo-700">
                      {ro.code}
                    </span>
                    <span className="text-slate-900">{ro.objective}</span>
                  </div>
                  {canEditProtocol && (
                    <ActionForm action={deleteResearchObjective} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                      <input type="hidden" name="reviewId" value={review.id} />
                      <input type="hidden" name="objectiveId" value={ro.id} />
                      {isLocked && (
                        <input
                          type="text"
                          name="changeRationale"
                          required
                          placeholder="Rationale to remove"
                          aria-label={`Rationale to remove ${ro.code}`}
                          className="rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                        />
                      )}
                      <ConfirmButton
                        variant="ghost"
                        className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                        message={`Remove ${ro.code}?`}
                      >
                        Remove
                      </ConfirmButton>
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canEditProtocol && (
            <AddResearchObjectiveForm
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              nextCode={nextRoCode}
              isLocked={isLocked}
            />
          )}
        </Card>

        {/* ---------- Research questions ---------- */}
        <Card>
          <h2 id="questions" className="font-semibold text-slate-900">Research questions ({rqs.length})</h2>
          <p className="mt-1 text-xs text-slate-500">
            Every included primary study should contribute evidence to at least one research question (§10).
          </p>
          {rqs.length === 0 ? (
            <div className="my-4">
              <EmptyState>No research questions yet. Add at least one before locking the formal protocol.</EmptyState>
            </div>
          ) : (
            <ul className="my-3 divide-y divide-slate-100" aria-label="Research questions">
              {rqs.map((rq) => (
                <li key={rq.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1 text-sm">
                    <span className="mr-2 inline-flex rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-semibold text-indigo-700">
                      {rq.code}
                    </span>
                    <span className="text-slate-900">{rq.question}</span>
                  </div>
                  {canEditProtocol && (
                    <ActionForm action={deleteResearchQuestion} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                      <input type="hidden" name="reviewId" value={review.id} />
                      <input type="hidden" name="questionId" value={rq.id} />
                      {isLocked && (
                        <input
                          type="text"
                          name="changeRationale"
                          required
                          placeholder="Rationale to remove"
                          aria-label={`Rationale to remove ${rq.code}`}
                          className="rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                        />
                      )}
                      <ConfirmButton
                        variant="ghost"
                        className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                        message={`Remove ${rq.code}?`}
                      >
                        Remove
                      </ConfirmButton>
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canEditProtocol && (
            <AddResearchQuestionForm
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              nextCode={nextRqCode}
              isLocked={isLocked}
            />
          )}
        </Card>

        {/* ---------- Interactive Checklists (§31 & §32 — when Topic Coaching enabled) ---------- */}
        {features.topicCoaching && (
          <div className="grid gap-6 lg:grid-cols-2">
            <ChecklistCard
              title="Preliminary investigation (§31)"
              description="Exploratory learning targets before finalizing the review topic."
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              items={prelimItems}
              done={prelimDone}
              canContribute={canContribute}
            />
            <ChecklistCard
              title="Topic-selection checklist (§32)"
              description="Verify readiness before committing to a formal systematic review."
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              items={topicItems}
              done={topicDone}
              canContribute={canContribute}
            />
          </div>
        )}

        {/* ---------- Review-level Discussion & @mentions (Phase 5) ---------- */}
        <CommentThread ctx={ctx} target={{ reviewId: review.id }} />

        {/* ---------- Danger zone (managers only) ---------- */}
        {canManage && (
          <Card className="border-rose-200">
            <h2 className="font-semibold text-slate-900">Delete systematic review</h2>
            <p className="mt-1 text-sm text-slate-600">
              Permanently deletes this review, its research questions, eligibility criteria, checklists, and change log.
              Linked projects and submissions remain untouched.
            </p>
            <ActionForm action={deleteReview} className="mt-3">
              <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
              <input type="hidden" name="reviewId" value={review.id} />
              <ConfirmButton
                variant="danger"
                message={`Delete "${review.title}"? This removes ${impact.n} studies, ${impact.pdf} PDFs and ${rqs.length} questions. This can't be undone.`}
              >
                Delete review
              </ConfirmButton>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}

function ChecklistCard({
  title,
  description,
  tenantSlug,
  reviewId,
  items,
  done,
  canContribute,
}: {
  title: string;
  description: string;
  tenantSlug: string;
  reviewId: string;
  items: { id: string; label: string; done: boolean; note: string | null; author: string | null; updatedAt: Date | null }[];
  done: number;
  canContribute: boolean;
}) {
  return (
    <Card>
      <h2 className="font-semibold text-slate-900">{title}</h2>
      <p className="mt-0.5 text-xs text-slate-500">{description}</p>
      <div className="mt-3">
        <ProgressBar done={done} total={items.length} label={`${title} progress`} />
      </div>
      <ul className="mt-3 divide-y divide-slate-100" aria-label={title}>
        {items.map((item) => (
          <li key={item.id} className="py-2">
            {canContribute ? (
              <ActionForm
                action={toggleChecklistItem}
                success={item.done ? "Marked incomplete" : "Marked complete"}
                className="flex items-start justify-between gap-3"
              >
                <input type="hidden" name="tenantSlug" value={tenantSlug} />
                <input type="hidden" name="reviewId" value={reviewId} />
                <input type="hidden" name="itemId" value={item.id} />
                <span className={cn("text-sm", item.done ? "text-slate-500 line-through" : "text-slate-800")}>
                  {item.label}
                </span>
                <Button
                  type="submit"
                  variant="secondary"
                  aria-label={item.done ? `Uncheck: ${item.label}` : `Check: ${item.label}`}
                  aria-pressed={item.done}
                  className={cn(
                    "shrink-0 px-2 py-1 text-xs",
                    item.done && "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100",
                  )}
                >
                  {item.done ? "✓ Done" : "Mark"}
                </Button>
              </ActionForm>
            ) : (
              <div className="flex items-start justify-between gap-3">
                <span className={cn("text-sm", item.done ? "text-slate-500 line-through" : "text-slate-800")}>
                  {item.label}
                </span>
                <span className="shrink-0 text-xs text-slate-500">{item.done ? "✓ Done" : "Open"}</span>
              </div>
            )}
            {item.author && (
              <p className="mt-1 text-xs text-slate-500">
                Updated by {item.author} · {item.updatedAt?.toISOString().slice(0, 10)}
              </p>
            )}
            {item.note && <p className="mt-1 whitespace-pre-wrap text-sm">{item.note}</p>}
            {canContribute && (
              <details className="mt-1 text-xs">
                <summary className="cursor-pointer text-indigo-700">{item.note ? "Edit note" : "Add note"}</summary>
                <DraftForm name={`checklist:${item.id}`} action={saveChecklistNote} className="mt-2 flex flex-wrap gap-2">
                  <input type="hidden" name="tenantSlug" value={tenantSlug} />
                  <input type="hidden" name="reviewId" value={reviewId} />
                  <input type="hidden" name="itemId" value={item.id} />
                  <textarea
                    name="note"
                    aria-label="Checklist note"
                    maxLength={1000}
                    defaultValue={item.note ?? ""}
                    className="min-w-0 flex-1 rounded border bg-surface p-2"
                  />
                  <SubmitButton variant="secondary">Save note</SubmitButton>
                </DraftForm>
              </details>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
