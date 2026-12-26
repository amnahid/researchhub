// =============================================================
// SEARCHES, BATCH IMPORT & STUDY POOL (/t/[slug]/reviews/[id]/searches)
// Part III (§9–11) + Part V (§20–21).
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, desc, eq, notInArray } from "drizzle-orm";
import { db } from "@/db";
import {
  libraryReferences,
  projects,
  reviewSearches,
  reviewStudies,
  users,
} from "@/db/schema";
import { fullDateTime } from "@/lib/dates";
import { DISCOVERY_METHOD_LABELS } from "@/lib/prisma";
import { getTenantReviewAccess } from "@/lib/reviews";
import { requireTenantAccess } from "@/lib/tenant";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SubmitButton } from "@/components/submit-button";
import { Card, EmptyState, FilterLinks, cn, formatDate } from "@/components/ui";
import { ReviewHeader } from "../review-header";
import {
  deleteReviewSearch,
  promoteExploratoryToFormal,
  removeStudy,
  updateStudyCategories,
} from "./actions";
import { AddFromLibraryForm, BatchImportCard, OpenAlexDiscoveryPanel, SearchLogSection } from "./searches-workbench";

export const metadata = { title: "Searches & Import" };

export default async function ReviewSearchesPage(props: PageProps<"/t/[slug]/reviews/[id]/searches">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canContribute } = access;
  const searchParams = await props.searchParams;
  const poolFilter = textParam(searchParams.pool);

  const [searches, studies, [linkedProject], [approver], [locker]] = await Promise.all([
    db
      .select({
        id: reviewSearches.id,
        phase: reviewSearches.phase,
        databaseName: reviewSearches.databaseName,
        queryString: reviewSearches.queryString,
        filtersNote: reviewSearches.filtersNote,
        searchedAt: reviewSearches.searchedAt,
        recordsRetrieved: reviewSearches.recordsRetrieved,
        duplicatesRemoved: reviewSearches.duplicatesRemoved,
        pilotCheckNote: reviewSearches.pilotCheckNote,
        actorName: users.name,
      })
      .from(reviewSearches)
      .leftJoin(users, eq(reviewSearches.createdById, users.id))
      .where(and(eq(reviewSearches.tenantId, ctx.tenant.id), eq(reviewSearches.reviewId, review.id)))
      .orderBy(desc(reviewSearches.searchedAt)),
    db
      .select({
        id: reviewStudies.id,
        referenceId: reviewStudies.referenceId,
        paperCode: reviewStudies.paperCode,
        pool: reviewStudies.pool,
        discoveryMethod: reviewStudies.discoveryMethod,
        isReview: reviewStudies.isReview,
        isFoundational: reviewStudies.isFoundational,
        isPrimary: reviewStudies.isPrimary,
        finalDecision: reviewStudies.finalDecision,
        screeningStage: reviewStudies.screeningStage,
        title: libraryReferences.title,
        authors: libraryReferences.authors,
        year: libraryReferences.year,
        venue: libraryReferences.venue,
        doi: libraryReferences.doi,
        citationKey: libraryReferences.citationKey,
      })
      .from(reviewStudies)
      .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
      .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)))
      .orderBy(asc(reviewStudies.paperCode)),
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

  const linkedRefIds = studies.map((s) => s.referenceId);
  const availableRefs = await db
    .select({
      id: libraryReferences.id,
      citationKey: libraryReferences.citationKey,
      title: libraryReferences.title,
      year: libraryReferences.year,
    })
    .from(libraryReferences)
    .where(
      and(
        eq(libraryReferences.tenantId, ctx.tenant.id),
        eq(libraryReferences.groupId, group.id),
        linkedRefIds.length ? notInArray(libraryReferences.id, linkedRefIds) : undefined,
      ),
    )
    .orderBy(asc(libraryReferences.citationKey))
    .limit(500);

  const formalSearches = searches.filter((s) => s.phase === "formal");
  const totalRetrieved = formalSearches.reduce((sum, s) => sum + s.recordsRetrieved, 0);
  const totalDuplicates = formalSearches.reduce((sum, s) => sum + s.duplicatesRemoved, 0);
  const formalStudiesCount = studies.filter((s) => s.pool === "formal").length;
  const exploratoryCount = studies.length - formalStudiesCount;

  const visibleStudies = studies.filter((s) => {
    if (poolFilter === "formal") return s.pool === "formal";
    if (poolFilter === "exploratory") return s.pool === "exploratory";
    return true;
  });

  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={linkedProject ?? null}
        approverName={approver?.name ?? null}
        lockerName={locker?.name ?? null}
        activeTab="searches"
      />

      <div className="space-y-6">
        {!review.protocolLockedAt && (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <strong>Methodological reminder:</strong> Your review protocol is not locked yet. For a formal PRISMA 2020
            systematic review, finalize and lock your RQs and eligibility criteria on the{" "}
            <Link href={`${ctx.basePath}/reviews/${review.id}/protocol`} className="font-medium underline">
              Protocol
            </Link>{" "}
            tab before running formal database searches.
          </div>
        )}

        {/* ---------- Summary metrics ---------- */}
        <div className="grid gap-4 sm:grid-cols-4">
          <Card>
            <div className="text-xs font-medium text-slate-500">Formal searches</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900">{formalSearches.length}</div>
          </Card>
          <Card>
            <div className="text-xs font-medium text-slate-500">Records retrieved</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900">{totalRetrieved}</div>
          </Card>
          <Card>
            <div className="text-xs font-medium text-slate-500">Duplicates removed</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900">{totalDuplicates}</div>
          </Card>
          <Card>
            <div className="text-xs font-medium text-slate-500">Studies in pool</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900">
              {formalStudiesCount}
              <span className="ml-2 text-xs font-normal text-slate-500">+{exploratoryCount} exploratory</span>
            </div>
          </Card>
        </div>

        {/* ---------- Boolean query builder + log search ---------- */}
        {canContribute && <SearchLogSection tenantSlug={ctx.tenant.slug} reviewId={review.id} today={today} />}

        {/* ---------- Search log history ---------- */}
        <Card>
          <h2 className="font-semibold text-slate-900">Search log ({searches.length})</h2>
          {searches.length === 0 ? (
            <div className="mt-3">
              <EmptyState>No database searches logged yet.</EmptyState>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100" aria-label="Search log">
              {searches.map((s) => (
                <li key={s.id} className="py-3 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">{s.databaseName}</span>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-medium",
                            s.phase === "formal"
                              ? "bg-indigo-50 text-indigo-700"
                              : "bg-slate-100 text-slate-600",
                          )}
                        >
                          {s.phase}
                        </span>
                        <span className="text-xs text-slate-500">
                          {s.recordsRetrieved} retrieved · {s.duplicatesRemoved} duplicates removed
                        </span>
                      </div>
                      <pre className="mt-1.5 whitespace-pre-wrap rounded bg-slate-50 px-2 py-1 font-mono text-xs text-slate-700">
                        {s.queryString}
                      </pre>
                      {(s.filtersNote || s.pilotCheckNote) && (
                        <p className="mt-1 text-xs text-slate-500">
                          {s.filtersNote && <>Filters: {s.filtersNote}</>}
                          {s.filtersNote && s.pilotCheckNote && " · "}
                          {s.pilotCheckNote && <>Pilot: {s.pilotCheckNote}</>}
                        </p>
                      )}
                      <p className="mt-1 text-xs text-slate-400">
                        <time dateTime={s.searchedAt.toISOString()} title={fullDateTime(s.searchedAt)}>
                          {formatDate(s.searchedAt)}
                        </time>
                        {s.actorName && <> · {s.actorName}</>}
                      </p>
                    </div>
                    {canContribute && (
                      <ActionForm action={deleteReviewSearch} success="Search entry deleted">
                        <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                        <input type="hidden" name="reviewId" value={review.id} />
                        <input type="hidden" name="searchId" value={s.id} />
                        <ConfirmButton
                          variant="ghost"
                          className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                          message={`Delete search log for ${s.databaseName}?`}
                        >
                          Delete
                        </ConfirmButton>
                      </ActionForm>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* ---------- Batch Import ---------- */}
        {canContribute && (
          <BatchImportCard
            tenantSlug={ctx.tenant.slug}
            reviewId={review.id}
            searches={searches.map((s) => ({ id: s.id, databaseName: s.databaseName, phase: s.phase }))}
          />
        )}

        {/* ---------- OpenAlex Citation Snowballing (Phase 5) ---------- */}
        {canContribute && (
          <OpenAlexDiscoveryPanel
            tenantSlug={ctx.tenant.slug}
            reviewId={review.id}
            seedStudies={studies
              .filter((s): s is typeof s & { doi: string } => !!s.doi)
              .map((s) => ({ id: s.id, paperCode: s.paperCode, title: s.title, doi: s.doi }))}
          />
        )}

        {/* ---------- Pull from Group Library ---------- */}
        {canContribute && (
          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-slate-900">Add from group reference library</h2>
                <p className="text-xs text-slate-500">Reuse papers already saved in {group.name}&apos;s library.</p>
              </div>
              <Link
                href={`${ctx.basePath}/groups/${group.id}/library`}
                className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
              >
                Open group library →
              </Link>
            </div>
            <AddFromLibraryForm
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              availableRefs={availableRefs}
            />
          </Card>
        )}

        {/* ---------- Study Pool ---------- */}
        <Card>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-900">Study pool ({visibleStudies.length})</h2>
              <p className="text-xs text-slate-500">
                Categories can overlap (e.g. a foundational paper can also be primary research, §9).
              </p>
            </div>
            <FilterLinks
              label="Filter by pool"
              items={[
                { href: `${ctx.basePath}/reviews/${review.id}/searches`, label: `All (${studies.length})`, active: !poolFilter },
                { href: `${ctx.basePath}/reviews/${review.id}/searches?pool=formal`, label: `Formal (${formalStudiesCount})`, active: poolFilter === "formal" },
                { href: `${ctx.basePath}/reviews/${review.id}/searches?pool=exploratory`, label: `Exploratory (${exploratoryCount})`, active: poolFilter === "exploratory" },
              ]}
            />
          </div>

          {visibleStudies.length === 0 ? (
            <EmptyState>No studies in this pool yet. Import a .ris/.bib/.csv batch or add from the group library.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100" aria-label="Study pool">
              {visibleStudies.map((s) => (
                <li key={s.id} className="py-3 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                          {s.paperCode}
                        </code>
                        <span className="font-medium text-slate-900">{s.title}</span>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-medium",
                            s.pool === "formal"
                              ? "bg-indigo-50 text-indigo-700"
                              : "bg-amber-50 text-amber-800",
                          )}
                        >
                          {s.pool}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                          {s.finalDecision.replace(/_/g, " ")}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        {[s.authors, s.venue, s.year].filter(Boolean).join(" · ") || s.citationKey}
                        {" · "}
                        {DISCOVERY_METHOD_LABELS[s.discoveryMethod]}
                        {s.doi && <> · doi:{s.doi}</>}
                      </p>

                      {canContribute && (
                        <ActionForm
                          action={updateStudyCategories}
                          success="Categories updated"
                          className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-700"
                        >
                          <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                          <input type="hidden" name="reviewId" value={review.id} />
                          <input type="hidden" name="studyId" value={s.id} />
                          <label className="flex items-center gap-1">
                            <input type="checkbox" name="isPrimary" defaultChecked={s.isPrimary} className="size-3.5 accent-indigo-600" />
                            Primary
                          </label>
                          <label className="flex items-center gap-1">
                            <input type="checkbox" name="isReview" defaultChecked={s.isReview} className="size-3.5 accent-indigo-600" />
                            Review
                          </label>
                          <label className="flex items-center gap-1">
                            <input type="checkbox" name="isFoundational" defaultChecked={s.isFoundational} className="size-3.5 accent-indigo-600" />
                            Foundational
                          </label>
                          <SubmitButton variant="ghost" className="px-2 py-0.5 text-xs text-indigo-600">
                            Save tags
                          </SubmitButton>
                        </ActionForm>
                      )}
                    </div>

                    {canContribute && (
                      <div className="flex flex-wrap items-center gap-2">
                        {s.pool === "exploratory" && (
                          <ActionForm
                            action={promoteExploratoryToFormal}
                            success={`${s.paperCode} moved to formal pool (pending screening)`}
                          >
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="reviewId" value={review.id} />
                            <input type="hidden" name="studyId" value={s.id} />
                            <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs">
                              Promote to formal
                            </SubmitButton>
                          </ActionForm>
                        )}
                        <ActionForm action={removeStudy} success={`Removed ${s.paperCode}`}>
                          <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                          <input type="hidden" name="reviewId" value={review.id} />
                          <input type="hidden" name="studyId" value={s.id} />
                          <ConfirmButton
                            variant="ghost"
                            className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                            message={`Remove ${s.paperCode} from this review? It stays in the group library.`}
                          >
                            Remove
                          </ConfirmButton>
                        </ActionForm>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
