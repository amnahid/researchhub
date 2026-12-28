// =============================================================
// FORMAL PROTOCOL & ELIGIBILITY CRITERIA (/t/[slug]/reviews/[id]/protocol)
// Part V (§18–22): printable summary, IC/EC criteria, lock gate,
// and immutable post-lock amendment log.
// =============================================================

import { notFound, redirect } from "next/navigation";
import { asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { projects, reviewCriteria, reviewObjectives, reviewProtocolChanges, reviewQuestions, users } from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { getTenantReviewAccess } from "@/lib/reviews";
import { fullDateTime } from "@/lib/dates";
import { SCREENING_MODE_LABELS, nextSequenceCode } from "@/lib/review-templates";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { PrintButton } from "@/components/print-button";
import { SubmitButton } from "@/components/submit-button";
import { Card, EmptyState, formatDate } from "@/components/ui";
import { deleteCriterion, lockProtocol } from "../actions";
import { ReviewHeader } from "../review-header";
import { AddCriterionForm, ProtocolDetailsForm } from "./protocol-forms";

export const metadata = { title: "Review protocol" };

export default async function ReviewProtocolPage(props: PageProps<"/t/[slug]/reviews/[id]/protocol">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canManage, canContribute } = access;
  const isLocked = !!review.protocolLockedAt;
  const canEditProtocol = isLocked ? canManage : canContribute;

  const [ros, rqs, criteria, changes, [linkedProject], [approver], [locker]] = await Promise.all([
    db.select().from(reviewObjectives).where(eq(reviewObjectives.reviewId, review.id)).orderBy(asc(reviewObjectives.position)),
    db.select().from(reviewQuestions).where(eq(reviewQuestions.reviewId, review.id)).orderBy(asc(reviewQuestions.position)),
    db
      .select()
      .from(reviewCriteria)
      .where(eq(reviewCriteria.reviewId, review.id))
      .orderBy(asc(reviewCriteria.position), asc(reviewCriteria.createdAt)),
    db
      .select({
        id: reviewProtocolChanges.id,
        section: reviewProtocolChanges.section,
        whatChanged: reviewProtocolChanges.whatChanged,
        rationale: reviewProtocolChanges.rationale,
        createdAt: reviewProtocolChanges.createdAt,
        actorName: users.name,
      })
      .from(reviewProtocolChanges)
      .leftJoin(users, eq(reviewProtocolChanges.changedById, users.id))
      .where(eq(reviewProtocolChanges.reviewId, review.id))
      .orderBy(desc(reviewProtocolChanges.createdAt)),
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

  const inclusion = criteria.filter((c) => c.kind === "inclusion");
  const exclusion = criteria.filter((c) => c.kind === "exclusion");

  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={linkedProject ?? null}
        approverName={approver?.name ?? null}
        lockerName={locker?.name ?? null}
        activeTab="protocol"
      />

      <div className="space-y-6">
        {/* ---------- Lock banner & print ---------- */}
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-semibold text-slate-900">
                {isLocked ? "Formal protocol is locked" : "Draft protocol (not locked yet)"}
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                {isLocked
                  ? `Locked on ${formatDate(review.protocolLockedAt!)}. Every subsequent edit to scope, RQs, criteria, or protocol details requires a logged rationale.`
                  : "Develop and verify your protocol before formal searching and screening. Locking requires at least 1 RQ and 1 inclusion criterion."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 print:hidden">
              <PrintButton />
              {canManage && !isLocked && (
                <ActionForm action={lockProtocol} success="Protocol locked">
                  <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                  <input type="hidden" name="reviewId" value={review.id} />
                  <SubmitButton pendingText="Locking...">Lock protocol</SubmitButton>
                </ActionForm>
              )}
            </div>
          </div>

          {review.screeningMode === "single" && (
            <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Single-reviewer screening selected: remember to acknowledge this limitation transparently in your
              manuscript&apos;s Methodology section (§22).
            </p>
          )}
        </Card>

        {/* ---------- Printable Protocol Summary ---------- */}
        <Card>
          <h2 className="font-semibold text-slate-900">Protocol summary</h2>
          <dl className="mt-3 grid gap-4 text-sm md:grid-cols-2">
            <div>
              <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">Objective</dt>
              <dd className="mt-0.5 text-slate-800">{review.objective || "Not specified yet."}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">Framework &amp; Screening</dt>
              <dd className="mt-0.5 text-slate-800">
                {review.frameworkType.toUpperCase()} · {SCREENING_MODE_LABELS[review.screeningMode].label}
              </dd>
            </div>
            {ros.length > 0 && (
              <div className="md:col-span-2">
                <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">
                  Research objectives ({ros.length})
                </dt>
                <dd className="mt-1">
                  <ul className="space-y-1">
                    {ros.map((ro) => (
                      <li key={ro.id}>
                        <span className="mr-2 font-semibold text-indigo-700">{ro.code}:</span>
                        {ro.objective}
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            )}
            <div className="md:col-span-2">
              <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">
                Research questions ({rqs.length})
              </dt>
              <dd className="mt-1">
                {rqs.length === 0 ? (
                  <span className="text-slate-500">None yet.</span>
                ) : (
                  <ul className="space-y-1">
                    {rqs.map((rq) => (
                      <li key={rq.id}>
                        <span className="mr-2 font-semibold text-indigo-700">{rq.code}:</span>
                        {rq.question}
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          </dl>
        </Card>

        {/* ---------- Inclusion & Exclusion Criteria (§22) ---------- */}
        <div className="grid gap-6 lg:grid-cols-2">
          <CriteriaCard
            title={`Inclusion criteria (${inclusion.length})`}
            kind="inclusion"
            items={inclusion}
            tenantSlug={ctx.tenant.slug}
            reviewId={review.id}
            isLocked={isLocked}
            canEdit={canEditProtocol}
            nextCode={nextSequenceCode("IC", inclusion)}
          />
          <CriteriaCard
            title={`Exclusion criteria (${exclusion.length})`}
            kind="exclusion"
            items={exclusion}
            tenantSlug={ctx.tenant.slug}
            reviewId={review.id}
            isLocked={isLocked}
            canEdit={canEditProtocol}
            nextCode={nextSequenceCode("EC", exclusion)}
          />
        </div>

        {/* ---------- Protocol details form ---------- */}
        <Card>
          <h2 className="font-semibold">Protocol record</h2>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            {Object.entries({
              ...review.frameworkData,
              registration: [review.registryName, review.registryId, review.registryUrl].filter(Boolean).join(" · "),
              searchStrategy: review.searchStrategyNotes,
              qualityPlan: review.qualityPlan,
              synthesisPlan: review.synthesisPlan,
            })
              .filter(([, value]) => value)
              .map(([key, value]) => (
                <div key={key}>
                  <dt className="font-medium capitalize">{key.replace(/[A-Z]/g, (m) => " " + m.toLowerCase())}</dt>
                  <dd className="whitespace-pre-wrap break-words text-slate-600">{value}</dd>
                </div>
              ))}
          </dl>
          {review.protocolSnapshot ? (
            <details className="mt-4">
              <summary className="cursor-pointer font-medium text-indigo-700">Original protocol v1.0</summary>
              <dl data-testid="protocol-baseline" className="mt-3 grid gap-3 rounded bg-slate-50 p-4 text-sm sm:grid-cols-2">
                {Object.entries(review.protocolSnapshot).map(([key, value]) => (
                  <div key={key} className="break-words">
                    <dt className="font-semibold capitalize">{key.replace(/[A-Z]/g, (m) => " " + m.toLowerCase())}</dt>
                    <dd className="whitespace-pre-wrap">
                      {Array.isArray(value) ? (
                        <ul className="list-inside list-disc">
                          {value.map((item, i) => (
                            <li key={i}>
                              {typeof item === "string"
                                ? item
                                : [item.code, item.question ?? item.description, item.domain, item.applicability]
                                    .filter(Boolean)
                                    .join(" · ")}
                            </li>
                          ))}
                        </ul>
                      ) : value && typeof value === "object" ? (
                        Object.entries(value)
                          .filter(([, term]) => term)
                          .map(([field, term]) => (
                            <p key={field} className="capitalize">
                              {field} · <span className="normal-case">{String(term)}</span>
                            </p>
                          ))
                      ) : (
                        String(value || "—")
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          ) : (
            isLocked && <p className="mt-2 text-xs">This protocol was locked before snapshots were available.</p>
          )}
        </Card>
        <Card className="print:hidden">
          <h2 className="mb-4 font-semibold text-slate-900">Protocol details &amp; registry</h2>
          {canEditProtocol ? (
            <ProtocolDetailsForm tenantSlug={ctx.tenant.slug} review={review} />
          ) : (
            <p className="text-xs text-slate-600">
              {isLocked
                ? "Protocol is locked — only review managers can submit formal protocol amendments."
                : "Read-only access — protocol details cannot be edited."}
            </p>
          )}
        </Card>

        {/* ---------- Immutable Change Log (§18) ---------- */}
        {(isLocked || changes.length > 0) && (
          <Card>
            <h2 className="font-semibold text-slate-900">Protocol change log ({changes.length})</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Every change made after locking the protocol is permanently recorded here with its rationale.
            </p>
            {changes.length === 0 ? (
              <div className="mt-3">
                <EmptyState>No protocol locks or amendments recorded yet.</EmptyState>
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100" aria-label="Protocol change log">
                {changes.map((ch) => (
                  <li key={ch.id} className="py-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                          {ch.section}
                        </span>
                        <span className="font-medium text-slate-900">
                          <span className="whitespace-pre-wrap">{ch.whatChanged}</span>
                        </span>
                      </div>
                      <time
                        dateTime={ch.createdAt.toISOString()}
                        title={fullDateTime(ch.createdAt)}
                        className="text-xs text-slate-500"
                      >
                        {formatDate(ch.createdAt)}
                      </time>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      <span className="font-medium">Rationale:</span> {ch.rationale}
                      {ch.actorName && <span className="text-slate-400"> · {ch.actorName}</span>}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
      </div>
    </>
  );
}

function CriteriaCard({
  title,
  kind,
  items,
  tenantSlug,
  reviewId,
  isLocked,
  canEdit,
  nextCode,
}: {
  title: string;
  kind: "inclusion" | "exclusion";
  items: { id: string; code: string; description: string; domain: string | null; applicability: string | null }[];
  tenantSlug: string;
  reviewId: string;
  isLocked: boolean;
  canEdit: boolean;
  nextCode: string;
}) {
  return (
    <Card>
      <h2 className="font-semibold text-slate-900">{title}</h2>
      {items.length === 0 ? (
        <div className="my-3">
          <EmptyState>No {kind} criteria yet.</EmptyState>
        </div>
      ) : (
        <ul className="my-3 divide-y divide-slate-100" aria-label={title}>
          {items.map((c) => (
            <li key={c.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <span
                  className={
                    kind === "inclusion"
                      ? "mr-2 inline-flex rounded bg-emerald-50 px-1.5 py-0.5 text-xs font-semibold text-emerald-800"
                      : "mr-2 inline-flex rounded bg-rose-50 px-1.5 py-0.5 text-xs font-semibold text-rose-700"
                  }
                >
                  {c.code}
                </span>
                <span className="text-slate-800">{c.description}</span>
                <p className="mt-1 text-xs text-slate-500">{[c.domain, c.applicability].filter(Boolean).join(" · ")}</p>
              </div>
              {canEdit && (
                <ActionForm action={deleteCriterion} className="flex flex-wrap items-center gap-2 print:hidden">
                  <input type="hidden" name="tenantSlug" value={tenantSlug} />
                  <input type="hidden" name="reviewId" value={reviewId} />
                  <input type="hidden" name="criterionId" value={c.id} />
                  {isLocked && (
                    <input
                      type="text"
                      name="changeRationale"
                      required
                      placeholder="Rationale"
                      aria-label={`Rationale to remove ${c.code}`}
                      className="w-32 rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                    />
                  )}
                  <ConfirmButton
                    variant="ghost"
                    className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                    message={`Remove ${c.code}?`}
                  >
                    Remove
                  </ConfirmButton>
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="print:hidden">
          <AddCriterionForm
            tenantSlug={tenantSlug}
            reviewId={reviewId}
            kind={kind}
            nextCode={nextCode}
            isLocked={isLocked}
          />
        </div>
      )}
    </Card>
  );
}
