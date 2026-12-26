// =============================================================
// MANUSCRIPT OUTLINE, HYBRID VENUES & PROMOTE TO SUBMISSION
// (/t/[slug]/reviews/[id]/manuscript)
// Implements Guide §27 (manuscript structure), §28 (venue selection
// & submission package checklist), Option C hybrid venues, and
// one-click Promote to Paper Submission.
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  projects,
  reviewChecklists,
  reviewStudies,
  reviewTargetVenues,
  submissions,
  users,
  venues,
} from "@/db/schema";
import {
  TARGET_VENUE_STATUS_LABELS,
  VENUE_REVIEW_POLICY_LABELS,
  submissionPackageChecklistRows,
} from "@/lib/review-synthesis";
import { getTenantReviewAccess } from "@/lib/reviews";
import { requireTenantAccess } from "@/lib/tenant";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { Button, Card, ProgressBar, cn } from "@/components/ui";
import { ReviewHeader } from "../review-header";
import {
  deleteTargetVenue,
  updateSubmissionPackageItem,
  updateTargetVenueStatus,
} from "./actions";
import {
  AddTargetVenueForm,
  ManuscriptDraftForm,
  PromoteReviewForm,
} from "./manuscript-workbench";

export const metadata = { title: "Manuscript & Venues" };

export default async function ReviewManuscriptPage(props: PageProps<"/t/[slug]/reviews/[id]/manuscript">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canContribute, canManage, canCreateSubmissions } = access;

  const [
    targetVenues,
    tenantVenues,
    studies,
    initialSubChecklist,
    [linkedProject],
    [linkedSubmission],
    [approver],
    [locker],
  ] = await Promise.all([
    db
      .select()
      .from(reviewTargetVenues)
      .where(and(eq(reviewTargetVenues.tenantId, ctx.tenant.id), eq(reviewTargetVenues.reviewId, review.id)))
      .orderBy(asc(reviewTargetVenues.createdAt)),
    db
      .select({ id: venues.id, name: venues.name, type: venues.type })
      .from(venues)
      .where(eq(venues.tenantId, ctx.tenant.id))
      .orderBy(asc(venues.name)),
    db
      .select({ pool: reviewStudies.pool, finalDecision: reviewStudies.finalDecision })
      .from(reviewStudies)
      .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id))),
    db
      .select()
      .from(reviewChecklists)
      .where(and(eq(reviewChecklists.reviewId, review.id), eq(reviewChecklists.kind, "submission_package")))
      .orderBy(asc(reviewChecklists.position)),
    review.projectId
      ? db.select({ id: projects.id, title: projects.title }).from(projects).where(eq(projects.id, review.projectId))
      : Promise.resolve([]),
    review.submissionId
      ? db.select({ id: submissions.id, title: submissions.title }).from(submissions).where(eq(submissions.id, review.submissionId))
      : Promise.resolve([]),
    review.topicApprovedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.topicApprovedById))
      : Promise.resolve([]),
    review.protocolLockedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.protocolLockedById))
      : Promise.resolve([]),
  ]);

  // Seed the 7 §28 submission package checklist items lazily only when missing
  let subChecklist = initialSubChecklist;
  if (subChecklist.length === 0) {
    await db
      .insert(reviewChecklists)
      .values(submissionPackageChecklistRows(review.id))
      .onConflictDoNothing();
    subChecklist = await db
      .select()
      .from(reviewChecklists)
      .where(and(eq(reviewChecklists.reviewId, review.id), eq(reviewChecklists.kind, "submission_package")))
      .orderBy(asc(reviewChecklists.position));
  }

  const includedCount = studies.filter((s) => s.pool === "formal" && s.finalDecision === "included").length;
  const primaryLinkedVenue =
    targetVenues.find((tv) => tv.status === "primary" && tv.venueId)?.venueId ??
    targetVenues.find((tv) => tv.venueId)?.venueId ??
    "";
  const checklistDone = subChecklist.filter((i) => i.done).length;
  const exportBase = `/api/t/${ctx.tenant.slug}/reviews/${review.id}/export`;

  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={linkedProject ?? null}
        linkedSubmission={linkedSubmission ?? null}
        approverName={approver?.name ?? null}
        lockerName={locker?.name ?? null}
        activeTab="manuscript"
      />

      <div className="space-y-6">
        {/* ---------- Export Package & Promote to Paper Submission ---------- */}
        <Card className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Export package &amp; publication pipeline</h2>
              <p className="text-xs text-slate-600">
                Download your manuscript skeleton, diagrams, and bibliography, then promote directly to the group&apos;s
                Submissions pipeline.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {[
              { label: "Markdown (.md)", href: `${exportBase}?format=markdown` },
              { label: "LaTeX (.tex)", href: `${exportBase}?format=latex` },
              { label: "VOSviewer CSV", href: `${exportBase}?format=vosviewer-csv` },
              { label: "Included (.bib)", href: `${exportBase}?format=bib&pool=included` },
              { label: "PRISMA SVG", href: `${exportBase}?format=prisma-svg` },
              { label: "Quality SVG", href: `${exportBase}?format=quality-svg` },
              { label: "Synthesis SVG", href: `${exportBase}?format=synthesis-svg` },
            ].map((item) => (
              <a
                key={item.label}
                href={item.href}
                download
                className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {item.label}
              </a>
            ))}
          </div>

          {linkedSubmission ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
              <span>
                ✓ Promoted to paper submission: <strong>{linkedSubmission.title}</strong>
              </span>
              <Link
                href={`${ctx.basePath}/submissions/${linkedSubmission.id}`}
                className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
              >
                Open paper submission →
              </Link>
            </div>
          ) : canCreateSubmissions || canManage ? (
            <PromoteReviewForm
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              tenantVenues={tenantVenues.map((v) => ({ id: v.id, name: v.name }))}
              defaultVenueId={primaryLinkedVenue}
              includedCount={includedCount}
            />
          ) : (
            <p className="text-xs text-slate-500">
              You do not have permission to promote this review to a paper submission.
            </p>
          )}
        </Card>

        {/* ---------- Target Venues Shortlist (Option C, §28) ---------- */}
        <Card className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Target venues shortlist (§28)</h2>
            <p className="text-xs text-slate-600">
              Verify current scope, indexing, systematic-review policies, fees, and author guidelines before submitting.
              You can link shared workspace{" "}
              <Link href={`${ctx.basePath}/venues`} className="text-indigo-600 underline">
                Venues
              </Link>{" "}
              or track review-specific candidates here.
            </p>
          </div>

          <div className="overflow-x-auto rounded-md border border-slate-200">
            <table className="w-full min-w-[760px] divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Venue</th>
                  <th className="px-3 py-2.5 font-semibold">Accepts SLRs</th>
                  <th className="px-3 py-2.5 font-semibold">Indexing &amp; Fees</th>
                  <th className="px-3 py-2.5 font-semibold">Expectations / Fit</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-surface">
                {targetVenues.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-4 text-center text-slate-500">
                      No target venues shortlisted yet.
                    </td>
                  </tr>
                ) : (
                  targetVenues.map((tv) => (
                    <tr key={tv.id} className="hover:bg-slate-50/50">
                      <td className="px-3 py-2.5 align-top">
                        <div className="font-medium text-slate-900">
                          {tv.website ? (
                            <a href={tv.website} target="_blank" rel="noopener noreferrer nofollow" className="text-indigo-600 hover:underline">
                              {tv.name}
                            </a>
                          ) : (
                            tv.name
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-1.5 text-[11px] text-slate-500">
                          <span>{tv.venueType ?? "journal"}</span>
                          {tv.venueId && <span className="rounded bg-indigo-50 px-1 text-indigo-700">Workspace venue</span>}
                          {tv.authorGuidelinesUrl && (
                            <a
                              href={tv.authorGuidelinesUrl}
                              target="_blank"
                              rel="noopener noreferrer nofollow"
                              className="text-indigo-600 underline"
                            >
                              Guidelines
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 align-top whitespace-nowrap">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[11px] font-medium",
                            tv.acceptsReviews === "yes" && "bg-emerald-50 text-emerald-800",
                            tv.acceptsReviews === "conditional" && "bg-amber-50 text-amber-800",
                            tv.acceptsReviews === "no" && "bg-rose-50 text-rose-700",
                            tv.acceptsReviews === "unknown" && "bg-slate-100 text-slate-600",
                          )}
                        >
                          {VENUE_REVIEW_POLICY_LABELS[tv.acceptsReviews]}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-top text-slate-700">
                        <div>{tv.indexingStatus || "—"}</div>
                        {tv.feeNote && <div className="text-[11px] text-slate-500">{tv.feeNote}</div>}
                      </td>
                      <td className="max-w-xs px-3 py-2.5 align-top text-slate-700">
                        {tv.scopeFit && <div>{tv.scopeFit}</div>}
                        {tv.methodExpectations && (
                          <div className="text-[11px] text-slate-500">{tv.methodExpectations}</div>
                        )}
                        {tv.notes && <div className="text-[11px] text-slate-500">{tv.notes}</div>}
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        {canContribute ? (
                          <ActionForm action={updateTargetVenueStatus} success="Status updated" className="flex items-center gap-1">
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="reviewId" value={review.id} />
                            <input type="hidden" name="targetId" value={tv.id} />
                            <select
                              name="status"
                              defaultValue={tv.status}
                              aria-label={`Status for venue ${tv.name}`}
                              className="rounded border border-slate-300 bg-surface px-1.5 py-1 text-[11px] text-slate-900"
                            >
                              {Object.entries(TARGET_VENUE_STATUS_LABELS).map(([val, lbl]) => (
                                <option key={val} value={val}>
                                  {lbl}
                                </option>
                              ))}
                            </select>
                            <Button type="submit" variant="secondary" className="px-2 py-1 text-[11px]">
                              Save
                            </Button>
                          </ActionForm>
                        ) : (
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                            {TARGET_VENUE_STATUS_LABELS[tv.status]}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                        {canContribute && (
                          <ActionForm action={deleteTargetVenue} success="Removed">
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="reviewId" value={review.id} />
                            <input type="hidden" name="targetId" value={tv.id} />
                            <Button
                              type="submit"
                              variant="ghost"
                              aria-label={`Delete target venue ${tv.name}`}
                              className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                            >
                              Delete
                            </Button>
                          </ActionForm>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {canContribute && (
            <AddTargetVenueForm
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              tenantVenues={tenantVenues}
              venueTypes={ctx.tenant.venueTypes}
            />
          )}
        </Card>

        {/* ---------- §27 Structured Manuscript Outline ---------- */}
        <Card className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Manuscript outline (§27)</h2>
            <p className="text-xs text-slate-600">
              Draft each section here; exported Markdown and LaTeX files include your drafts plus live tables from the
              review.
            </p>
          </div>
          {canContribute ? (
            <ManuscriptDraftForm
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              draft={review.manuscriptDraft}
            />
          ) : (
            <p className="text-xs text-slate-500">
              Read-only access — download Markdown or LaTeX above to view the full manuscript draft.
            </p>
          )}
        </Card>

        {/* ---------- §28 Submission Package Checklist ---------- */}
        <Card>
          <h2 className="font-semibold text-slate-900">Submission package checklist (§28)</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Verify required submission components before sending the manuscript for peer review.
          </p>
          <div className="mt-3">
            <ProgressBar done={checklistDone} total={subChecklist.length} label="Submission package progress" />
          </div>
          <ul className="mt-3 divide-y divide-slate-100" aria-label="Submission package checklist">
            {subChecklist.map((item) => (
              <li key={item.id} className="space-y-2 py-2.5 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span className={item.done ? "text-slate-500 line-through" : "text-slate-800"}>{item.label}</span>
                  {canContribute ? (
                    <ActionForm action={updateSubmissionPackageItem} success={item.done ? "Unchecked" : "Checked"}>
                      <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                      <input type="hidden" name="reviewId" value={review.id} />
                      <input type="hidden" name="itemId" value={item.id} />
                      <input type="hidden" name="mode" value="toggle" />
                      <Button
                        type="submit"
                        variant="secondary"
                        aria-pressed={item.done}
                        aria-label={item.done ? `Uncheck: ${item.label}` : `Check: ${item.label}`}
                        className={cn(
                          "px-2 py-1 text-xs",
                          item.done && "border-emerald-200 bg-emerald-50 text-emerald-800",
                        )}
                      >
                        {item.done ? "✓ Done" : "Mark"}
                      </Button>
                    </ActionForm>
                  ) : (
                    <span className="text-xs text-slate-500">{item.done ? "✓ Done" : "Open"}</span>
                  )}
                </div>
                {canContribute ? (
                  <ActionForm action={updateSubmissionPackageItem} success="Note saved" className="flex flex-wrap items-center gap-2 print:hidden">
                    <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                    <input type="hidden" name="reviewId" value={review.id} />
                    <input type="hidden" name="itemId" value={item.id} />
                    <input type="hidden" name="mode" value="note" />
                    <input
                      type="text"
                      name="note"
                      defaultValue={item.note ?? ""}
                      placeholder="File name, link, or status note"
                      aria-label={`Note for ${item.label}`}
                      className="min-w-0 flex-1 rounded-md border border-slate-300 bg-surface px-2.5 py-1 text-xs text-slate-900"
                    />
                    <SubmitButton variant="ghost" className="px-2 py-1 text-xs text-indigo-600">
                      Save note
                    </SubmitButton>
                  </ActionForm>
                ) : (
                  item.note && <p className="text-xs text-slate-500">Note: {item.note}</p>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
