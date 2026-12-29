// =============================================================
// SEARCH LOG, BATCH IMPORT & STUDY POOL ACTIONS (Phase 2)
// Every action checks tenant membership, review access, and
// cross-tenant/group foreign key validity on the server.
// =============================================================

"use server";

import { lookupDoi } from "@/lib/crossref";
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  reviewScreeningVotes,
  REFERENCE_TYPES,
  REVIEW_DISCOVERY_METHODS,
  REVIEW_SEARCH_PHASES,
  REVIEW_STUDY_POOLS,
  libraryReferences,
  literatureReviews,
  reviewSearches,
  reviewStudies,
  studyPdfHistory,
  type ReviewSearchConcept,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { cleanCitationKey, makeCitationKey, normalizeDoi, toBibtexFile, type ReferenceType } from "@/lib/bibtex";
import { parseDateInput } from "@/lib/dates";
import type { FormState } from "@/lib/form-state";
import { fetchOpenAlexCitations, type CitationDirection } from "@/lib/openalex";
import { rateLimit } from "@/lib/rate-limit";
import { requireReviewAccess } from "@/lib/review-access";
import { nextPaperCodes, validateReviewReferenceLink, validateReviewStudyLink } from "@/lib/reviews";
import {
  MAX_IMPORT_BYTES,
  parseImportText,
  planStudyDeduplication,
  type ImportFormat,
  type ImportedRecord,
} from "@/lib/ris";
import { denyAccess } from "@/lib/security-log";
import { deleteFile } from "@/lib/storage";

async function loadReview(formDataOrSlug: FormData | string, reviewIdOpt?: string) {
  return requireReviewAccess(formDataOrSlug, {
    reviewId: reviewIdOpt,
    actionLabel: "modify review searches and studies",
  });
}

function refreshAll(basePath: string, reviewId: string, groupId: string) {
  revalidatePath(`${basePath}/reviews`);
  revalidatePath(`${basePath}/reviews/${reviewId}`);
  revalidatePath(`${basePath}/reviews/${reviewId}/searches`);
  revalidatePath(`${basePath}/reviews/${reviewId}/screening`);
  revalidatePath(`${basePath}/reviews/${reviewId}/studies`);
  revalidatePath(`${basePath}/reviews/${reviewId}/landscape`);
  revalidatePath(`${basePath}/groups/${groupId}/library`);
  revalidatePath(`${basePath}/library`);
}

// Allocate a unique citationKey within (tenantId, groupId) given an existing taken Set
function allocateLocalKey(takenKeys: Set<string>, wanted: string): string {
  const base = cleanCitationKey(wanted) || "ref";
  if (!takenKeys.has(base.toLowerCase())) {
    takenKeys.add(base.toLowerCase());
    return base;
  }
  for (const ch of "abcdefghijklmnopqrstuvwxyz") {
    const candidate = `${base}${ch}`;
    if (!takenKeys.has(candidate.toLowerCase())) {
      takenKeys.add(candidate.toLowerCase());
      return candidate;
    }
  }
  for (let i = 2; i < 9999; i++) {
    const candidate = `${base}${i}`;
    if (!takenKeys.has(candidate.toLowerCase())) {
      takenKeys.add(candidate.toLowerCase());
      return candidate;
    }
  }
  const fallback = `${base}-${Date.now().toString(36)}`;
  takenKeys.add(fallback.toLowerCase());
  return fallback;
}

// ---------------- LOG A SEARCH (§20–21) ----------------

const SearchSchema = z.object({
  phase: z.enum(REVIEW_SEARCH_PHASES),
  databaseName: z.string().trim().min(2, "Enter a database name").max(100),
  queryString: z.string().trim().min(2, "Enter the exact search string").max(4000),
  filtersNote: z.string().trim().max(1000),
  searchedAt: z.string().max(40),
  recordsRetrieved: z.coerce.number().int().min(0, "Must be 0 or more").max(1_000_000),
  duplicatesRemoved: z.coerce.number().int().min(0, "Must be 0 or more").max(1_000_000),
  pilotCheckNote: z.string().trim().max(1000),
});

export async function addReviewSearch(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const raw = {
    phase: String(formData.get("phase") ?? "formal"),
    databaseName: String(formData.get("databaseName") ?? ""),
    queryString: String(formData.get("queryString") ?? ""),
    filtersNote: String(formData.get("filtersNote") ?? ""),
    searchedAt: String(formData.get("searchedAt") ?? ""),
    recordsRetrieved: String(formData.get("recordsRetrieved") ?? "0"),
    duplicatesRemoved: String(formData.get("duplicatesRemoved") ?? "0"),
    pilotCheckNote: String(formData.get("pilotCheckNote") ?? ""),
  };
  const parsed = SearchSchema.safeParse(raw);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values: raw };
  const d = parsed.data;
  if (d.phase === "formal" && !review.protocolLockedAt)
    return { message: "Lock the protocol before logging formal searches.", values: raw };
  const automationRemoved = Number(formData.get("automationRemoved")),
    otherRemoved = Number(formData.get("otherRemoved"));
  const sourceType = formData.get("sourceType") === "register" ? "register" : "database";
  if (
    ![automationRemoved, otherRemoved].every((n) => Number.isInteger(n) && n >= 0) ||
    d.duplicatesRemoved + automationRemoved + otherRemoved > d.recordsRetrieved
  )
    return { message: "Pre-screen removals cannot exceed records retrieved.", values: raw };
  const optional = (key: string, max = 250) =>
    String(formData.get(key) ?? "")
      .trim()
      .slice(0, max) || null;
  const source = optional("searchId");
  const edit = source && formData.get("intent") === "edit";
  const [existing] = source
    ? await db
        .select()
        .from(reviewSearches)
        .where(
          and(
            eq(reviewSearches.id, source),
            eq(reviewSearches.reviewId, review.id),
            eq(reviewSearches.tenantId, ctx.tenant.id),
          ),
        )
    : [];
  if (source && !existing) return { message: "Search not found." };
  if (edit && existing?.phase !== d.phase) return { message: "Use a new search to change the phase." };
  const coverageFrom = optional("coverageFrom", 10),
    coverageTo = optional("coverageTo", 10);
  if (coverageFrom && coverageTo && coverageFrom > coverageTo)
    return { message: "Coverage end must follow its start.", values: raw };

  let concepts: ReviewSearchConcept[] = [];
  const conceptsRaw = String(formData.get("conceptsJson") ?? "").trim();
  if (conceptsRaw) {
    try {
      const json = JSON.parse(conceptsRaw);
      if (Array.isArray(json)) {
        concepts = json
          .slice(0, 20)
          .filter((c) => c && typeof c.concept === "string" && Array.isArray(c.synonyms))
          .map((c) => ({
            concept: String(c.concept).trim().slice(0, 80),
            synonyms: (c.synonyms as unknown[])
              .map((s) => String(s).trim().slice(0, 120))
              .filter(Boolean)
              .slice(0, 30),
          }))
          .filter((c) => c.concept || c.synonyms.length > 0);
      }
    } catch {
      concepts = [];
    }
  }

  const searchedDate = parseDateInput(d.searchedAt) ?? new Date();

  await db.transaction(async (tx) => {
    const fields = {
      automationRemoved,
      otherRemoved,
      sourceType,
      platform: optional("platform"),
      pressNote: optional("pressNote", 1000),
      coverageFrom,
      coverageTo,
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      phase: d.phase,
      databaseName: d.databaseName,
      queryString: d.queryString,
      concepts,
      filtersNote: d.filtersNote || null,
      searchedAt: searchedDate,
      recordsRetrieved: d.recordsRetrieved,
      duplicatesRemoved: d.duplicatesRemoved,
      pilotCheckNote: d.pilotCheckNote || null,
    };
    if (edit && existing)
      await tx
        .update(reviewSearches)
        .set(fields)
        .where(and(eq(reviewSearches.id, existing.id), eq(reviewSearches.reviewId, review.id)));
    else await tx.insert(reviewSearches).values({ ...fields, parentSearchId: source, createdById: ctx.user.id });
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `${edit ? "edited" : "logged"} ${d.phase} search on ${d.databaseName} (${d.recordsRetrieved} records)`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: `${edit ? "Updated" : "Logged"} ${d.databaseName} search` };
}

export async function deleteReviewSearch(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const searchId = String(formData.get("searchId") ?? "");

  const [existing] = await db
    .select({ id: reviewSearches.id, phase: reviewSearches.phase, databaseName: reviewSearches.databaseName })
    .from(reviewSearches)
    .where(
      and(
        eq(reviewSearches.id, searchId),
        eq(reviewSearches.reviewId, review.id),
        eq(reviewSearches.tenantId, ctx.tenant.id),
      ),
    );
  if (!existing) return { message: "Search log entry not found." };

  if (existing.phase === "formal") {
    const [linked] = await db
      .select({ id: reviewStudies.id })
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.pool, "formal"),
          eq(reviewStudies.sourceSearchId, existing.id),
        ),
      )
      .limit(1);
    if (linked) {
      return {
        message:
          "Cannot delete a formal search that still has linked studies. Remove those studies first so PRISMA identification counts stay accurate.",
      };
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(reviewSearches)
      .where(
        and(
          eq(reviewSearches.id, existing.id),
          eq(reviewSearches.reviewId, review.id),
          eq(reviewSearches.tenantId, ctx.tenant.id),
        ),
      );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `deleted search log entry for ${existing.databaseName}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: "Search entry deleted" };
}

// ---------------- BATCH IMPORT & DEDUPLICATION ----------------

export type ReviewImportPreview = {
  error?: string;
  success?: string;
  total?: number;
  freshCount?: number;
  duplicateCount?: number;
  entries?: {
    citationKey: string;
    title: string;
    year: number | null;
    authors: string | null;
    doi: string | null;
    duplicateReason: string | null;
    matchedTitle?: string;
  }[];
};

const FormatSchema = z.enum(["bibtex", "ris", "csv", "nbib", "wos"]);

async function loadExistingReviewStudies(tenantId: string, reviewId: string) {
  return db
    .select({
      authors: libraryReferences.authors,
      id: reviewStudies.id,
      doi: libraryReferences.doi,
      title: libraryReferences.title,
      year: libraryReferences.year,
    })
    .from(reviewStudies)
    .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
    .where(and(eq(reviewStudies.tenantId, tenantId), eq(reviewStudies.reviewId, reviewId)));
}

export async function previewReviewImport(
  tenantSlug: string,
  reviewId: string,
  formatRaw: string,
  text: string,
): Promise<ReviewImportPreview> {
  const { ctx, access } = await loadReview(tenantSlug, reviewId);
  const { review } = access;

  const formatParsed = FormatSchema.safeParse(formatRaw);
  if (!formatParsed.success) return { error: "Choose BibTeX, RIS, or CSV format." };
  if (typeof text !== "string" || !text.trim()) return { error: "Paste or upload bibliographic records first." };
  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES) return { error: "The file is bigger than 4 MB." };

  const limit = await rateLimit("reviewImport", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { error: limit.message };

  const parsed = parseImportText(formatParsed.data as ImportFormat, text);
  if (!parsed.ok) return { error: parsed.error };

  const existing = await loadExistingReviewStudies(ctx.tenant.id, review.id);
  const plan = planStudyDeduplication(parsed.entries, existing);

  return {
    total: plan.items.length,
    freshCount: plan.fresh.length,
    duplicateCount: plan.duplicateCount,
    entries: plan.items.map(({ entry, duplicateReason, matched }) => ({
      matchedTitle: matched?.title,
      citationKey: entry.citationKey,
      title: entry.title,
      year: entry.year,
      authors: entry.authors,
      doi: entry.doi,
      duplicateReason,
    })),
  };
}

export async function commitReviewImport(input: {
  tenantSlug: string;
  reviewId: string;
  keep?: number[];
  merge?: boolean;
  format: string;
  text: string;
  pool: string;
  sourceSearchId?: string;
  discoveryMethod: string;
  isReview: boolean;
  isFoundational: boolean;
  isPrimary: boolean;
}): Promise<ReviewImportPreview> {
  const { ctx, access } = await loadReview(input.tenantSlug, input.reviewId);
  const { review } = access;

  const formatParsed = FormatSchema.safeParse(input.format);
  const poolParsed = z.enum(REVIEW_STUDY_POOLS).safeParse(input.pool);
  const methodParsed = z.enum(REVIEW_DISCOVERY_METHODS).safeParse(input.discoveryMethod);
  if (!formatParsed.success || !poolParsed.success || !methodParsed.success) {
    return { error: "Invalid import options." };
  }
  if (poolParsed.data === "formal" && !review.protocolLockedAt)
    return { error: "Lock the protocol before importing formal studies." };
  if (typeof input.text !== "string" || !input.text.trim()) {
    return { error: "Paste or upload bibliographic records first." };
  }
  if (Buffer.byteLength(input.text, "utf8") > MAX_IMPORT_BYTES) {
    return { error: "The file is bigger than 4 MB." };
  }

  const limit = await rateLimit("reviewImport", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { error: limit.message };

  let validSearchId: string | null = null;
  let validSearchPhase: "exploratory" | "formal" | null = null;
  if (input.sourceSearchId) {
    const [searchRow] = await db
      .select({ id: reviewSearches.id, phase: reviewSearches.phase, recordsRetrieved: reviewSearches.recordsRetrieved })
      .from(reviewSearches)
      .where(
        and(
          eq(reviewSearches.id, input.sourceSearchId),
          eq(reviewSearches.reviewId, review.id),
          eq(reviewSearches.tenantId, ctx.tenant.id),
        ),
      );
    if (!searchRow) return { error: "The selected search log entry does not belong to this review." };
    validSearchId = searchRow.id;
    validSearchPhase = searchRow.phase;
  }

  const parsed = parseImportText(formatParsed.data, input.text);
  if (!parsed.ok) return { error: parsed.error };

  const existingStudies = await loadExistingReviewStudies(ctx.tenant.id, review.id);
  const plan = planStudyDeduplication(parsed.entries, existingStudies, new Set(Array.isArray(input.keep) ? input.keep : []));
  const fresh: ImportedRecord[] = plan.fresh;

  // Ensure at least one overlapping type checkbox stays true
  const isReview = !!input.isReview;
  const isFoundational = !!input.isFoundational;
  const isPrimary = !!input.isPrimary || (!isReview && !isFoundational);

  const insertedCount = await db.transaction(async (tx) => {
    if (input.merge === true)
      for (const { entry, matched, duplicateReason } of plan.items) {
        if (!duplicateReason || !matched?.id) continue;
        const [study] = await tx
          .select()
          .from(reviewStudies)
          .where(
            and(
              eq(reviewStudies.id, matched.id),
              eq(reviewStudies.tenantId, ctx.tenant.id),
              eq(reviewStudies.reviewId, review.id),
            ),
          );
        if (!study) continue;
        if (!study.abstract && entry.abstract)
          await tx.update(reviewStudies).set({ abstract: entry.abstract }).where(eq(reviewStudies.id, study.id));
        if (!matched.doi && entry.doi && access.canManage)
          await tx
            .update(libraryReferences)
            .set({ doi: entry.doi })
            .where(
              and(
                eq(libraryReferences.id, study.referenceId),
                eq(libraryReferences.groupId, review.groupId),
                eq(libraryReferences.tenantId, ctx.tenant.id),
                sql`${libraryReferences.doi} is null`,
              ),
            );
      }
    const groupRefs = await tx
      .select({ id: libraryReferences.id, key: libraryReferences.citationKey, doi: libraryReferences.doi })
      .from(libraryReferences)
      .where(and(eq(libraryReferences.tenantId, ctx.tenant.id), eq(libraryReferences.groupId, review.groupId)));

    const takenKeys = new Set(groupRefs.map((r) => r.key.toLowerCase()));
    const refIdByDoi = new Map<string, string>();
    for (const r of groupRefs) {
      const d = normalizeDoi(r.doi)?.toLowerCase();
      if (d) refIdByDoi.set(d, r.id);
    }

    const codes = await nextPaperCodes(review.id, fresh.length, tx);
    let added = 0;

    for (let i = 0; i < fresh.length; i++) {
      const entry = fresh[i];
      const normDoi = normalizeDoi(entry.doi)?.toLowerCase() ?? null;
      let referenceId = normDoi ? refIdByDoi.get(normDoi) : undefined;

      if (!referenceId) {
        const key = allocateLocalKey(
          takenKeys,
          entry.citationKey || makeCitationKey(entry.authors, entry.year, entry.title),
        );
        // Never spread `abstract` into libraryReferences (it has no abstract column)
        const [newRef] = await tx
          .insert(libraryReferences)
          .values({
            tenantId: ctx.tenant.id,
            groupId: review.groupId,
            citationKey: key,
            entryType: entry.entryType,
            title: entry.title,
            authors: entry.authors,
            year: entry.year,
            venue: entry.venue,
            volume: entry.volume,
            pages: entry.pages,
            doi: entry.doi,
            url: entry.url,
            bibtexRaw: entry.bibtexRaw,
            addedById: ctx.user.id,
          })
          .returning({ id: libraryReferences.id });
        referenceId = newRef.id;
        if (normDoi) refIdByDoi.set(normDoi, referenceId);
      }

      const [existingLink] = await tx
        .select({ id: reviewStudies.id })
        .from(reviewStudies)
        .where(and(eq(reviewStudies.reviewId, review.id), eq(reviewStudies.referenceId, referenceId)));
      if (existingLink) continue;

      await tx.insert(reviewStudies).values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        referenceId,
        paperCode: codes[i],
        pool: poolParsed.data,
        sourceSearchId: validSearchId,
        discoveryMethod: methodParsed.data,
        isReview,
        isFoundational,
        isPrimary,
        abstract: entry.abstract,
        readingStatus: poolParsed.data === "exploratory" ? "background_only" : "not_screened",
        screeningStage: "title_abstract",
        finalDecision: poolParsed.data === "exploratory" ? "background_only" : "pending",
        fullTextStatus: "unknown",
        addedById: ctx.user.id,
      });
      added++;
    }

    if (validSearchId && validSearchPhase === "formal" && poolParsed.data === "formal" && methodParsed.data === "database") {
      const [{ linkedCount }] = await tx
        .select({ linkedCount: sql<number>`count(*)` })
        .from(reviewStudies)
        .where(
          and(
            eq(reviewStudies.tenantId, ctx.tenant.id),
            eq(reviewStudies.reviewId, review.id),
            eq(reviewStudies.pool, "formal"),
            eq(reviewStudies.sourceSearchId, validSearchId),
          ),
        );
      await tx
        .update(reviewSearches)
        .set({
          duplicatesRemoved: sql`${reviewSearches.duplicatesRemoved} + ${plan.duplicateCount}`,
          recordsRetrieved: sql`case when ${reviewSearches.recordsRetrieved} < (${Number(linkedCount)} + ${reviewSearches.duplicatesRemoved} + ${plan.duplicateCount} + ${reviewSearches.automationRemoved} + ${reviewSearches.otherRemoved}) then (${Number(linkedCount)} + ${reviewSearches.duplicatesRemoved} + ${plan.duplicateCount} + ${reviewSearches.automationRemoved} + ${reviewSearches.otherRemoved}) else ${reviewSearches.recordsRetrieved} end`,
        })
        .where(
          and(
            eq(reviewSearches.id, validSearchId),
            eq(reviewSearches.reviewId, review.id),
            eq(reviewSearches.tenantId, ctx.tenant.id),
          ),
        );
    }

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `imported ${added} ${poolParsed.data} stud${added === 1 ? "y" : "ies"} (${plan.duplicateCount} duplicates skipped)`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );

    return added;
  });

  refreshAll(ctx.basePath, review.id, review.groupId);
  return {
    total: plan.items.length,
    freshCount: insertedCount,
    duplicateCount: plan.duplicateCount,
    success: `Imported ${insertedCount} stud${insertedCount === 1 ? "y" : "ies"}${plan.duplicateCount ? `, skipped ${plan.duplicateCount} duplicate${plan.duplicateCount === 1 ? "" : "s"}` : ""}.`,
  };
}

// ---------------- ADD FROM GROUP LIBRARY ----------------

export async function addStudyFromLibrary(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const referenceIds = [...new Set(formData.getAll("referenceId").map(String))];
  if (referenceIds.length > 50) return { message: "Select up to 50 references at once." };
  const referenceId = referenceIds[0];
  const poolParsed = z.enum(REVIEW_STUDY_POOLS).safeParse(String(formData.get("pool") ?? "formal"));
  const methodParsed = z.enum(REVIEW_DISCOVERY_METHODS).safeParse(String(formData.get("discoveryMethod") ?? "manual"));
  if (!referenceId || !poolParsed.success || !methodParsed.success) {
    return { message: "Choose a valid reference, pool, and discovery method." };
  }

  if (poolParsed.data === "formal" && !review.protocolLockedAt)
    return { message: "Lock the protocol before adding formal studies." };
  for (const referenceId of referenceIds) {
    const validRef = await validateReviewReferenceLink(ctx.tenant.id, review.groupId, referenceId);
    if (!validRef) {
      return denyAccess(ctx.user, "link cross-group or cross-tenant reference to review", ctx.tenant.id);
    }

    const [dup] = await db
      .select({ id: reviewStudies.id, paperCode: reviewStudies.paperCode })
      .from(reviewStudies)
      .where(and(eq(reviewStudies.reviewId, review.id), eq(reviewStudies.referenceId, referenceId)));
    if (dup) return { message: `That reference is already in this review (${dup.paperCode}).` };
  }
  const isReview = formData.get("isReview") === "on";
  const isFoundational = formData.get("isFoundational") === "on";
  const isPrimary = formData.get("isPrimary") === "on" || (!isReview && !isFoundational);

  const code = await db.transaction(async (tx) => {
    const codes = await nextPaperCodes(review.id, referenceIds.length, tx);
    for (const [index, referenceId] of referenceIds.entries()) {
      const paperCode = codes[index];
      await tx.insert(reviewStudies).values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        referenceId,
        paperCode,
        pool: poolParsed.data,
        discoveryMethod: methodParsed.data,
        isReview,
        isFoundational,
        isPrimary,
        readingStatus: poolParsed.data === "exploratory" ? "background_only" : "not_screened",
        finalDecision: poolParsed.data === "exploratory" ? "background_only" : "pending",
        addedById: ctx.user.id,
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
        action: `added studies ${codes.join(", ")} from group library`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return codes.join(", ");
  });

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: `Added ${code} to ${poolParsed.data} pool` };
}

// ---------------- STUDY POOL MANAGEMENT ----------------

export async function promoteExploratoryToFormal(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before promoting studies." };
  const studyId = String(formData.get("studyId") ?? "");

  const [study] = await db
    .select({ id: reviewStudies.id, paperCode: reviewStudies.paperCode, pool: reviewStudies.pool })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
    );
  if (!study) return { message: "Study not found." };
  if (study.pool === "formal") return { message: "Study is already in the formal pool." };

  // Guide §11 guardrail: promoted exploratory studies MUST go through formal screening
  await db.transaction(async (tx) => {
    await tx
      .update(reviewStudies)
      .set({
        pool: "formal",
        finalDecision: "pending",
        screeningStage: "title_abstract",
        readingStatus: "not_screened",
        fullTextStatus: "unknown",
        exclusionCriterionId: null,
        exclusionReason: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(reviewStudies.id, study.id),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
        ),
      );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `moved ${study.paperCode} from exploratory to formal pool (reset to pending screening)`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: `${study.paperCode} moved to formal pool (pending screening)` };
}

export async function updateStudyCategories(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");

  const isReview = formData.get("isReview") === "on";
  const isFoundational = formData.get("isFoundational") === "on";
  const isPrimary = formData.get("isPrimary") === "on";
  if (!isReview && !isFoundational && !isPrimary) {
    return { message: "Select at least one category (Review, Foundational, or Primary)." };
  }

  await db
    .update(reviewStudies)
    .set({
      isReview,
      isFoundational,
      isPrimary,
      reportGroup:
        String(formData.get("reportGroup") ?? "")
          .trim()
          .slice(0, 80) || null,
      updatedAt: new Date(),
    })
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
    );

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: "Categories updated" };
}

export async function removeStudy(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");

  const [study] = await db
    .select({ id: reviewStudies.id, paperCode: reviewStudies.paperCode, pdfFilePath: reviewStudies.pdfFilePath })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
    );
  if (!study) return { message: "Study not found." };

  const history = await db.select().from(studyPdfHistory).where(eq(studyPdfHistory.studyId,study.id));
  await db.transaction(async (tx) => {
    await tx
      .delete(reviewStudies)
      .where(
        and(
          eq(reviewStudies.id, study.id),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
        ),
      );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `removed study ${study.paperCode} from review`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  await Promise.allSettled(history.map(v=>deleteFile(v.path)));
  if (study.pdfFilePath) {
    await deleteFile(study.pdfFilePath);
  }

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: `Removed ${study.paperCode}` };
}

// ---------------- OPENALEX CITATION DISCOVERY (Phase 5) ----------------

export type OpenAlexPreviewState =
  | {
      message?: string;
      success?: string;
      direction?: CitationDirection;
      seedStudyId?: string;
      seedDoi?: string;
      page?: number;
      total?: number;
      items?: (ImportedRecord & { duplicateReason: string | null })[];
    }
  | undefined;

export async function discoverOpenAlexCitations(
  _prev: OpenAlexPreviewState,
  formData: FormData,
): Promise<OpenAlexPreviewState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const limit = await rateLimit("openalexLookup", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message };

  const direction: CitationDirection =
    String(formData.get("direction") ?? "backward") === "forward" ? "forward" : "backward";
  const seedStudyId = String(formData.get("seedStudyId") ?? "").trim();
  const manualDoi = String(formData.get("doi") ?? "").trim();

  let targetDoi = manualDoi;
  let validatedSeedId = "";
  if (seedStudyId) {
    if (!(await validateReviewStudyLink(ctx.tenant.id, review.id, seedStudyId))) {
      return { message: "Selected seed study does not belong to this review." };
    }
    const [seed] = await db
      .select({ doi: libraryReferences.doi })
      .from(reviewStudies)
      .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
      .where(and(eq(reviewStudies.id, seedStudyId), eq(reviewStudies.tenantId, ctx.tenant.id)));
    if (!seed?.doi) return { message: "Selected seed study does not have a DOI. Enter one manually." };
    targetDoi = seed.doi;
    validatedSeedId = seedStudyId;
  }

  const page = Math.max(1, Math.min(666, Math.floor(Number(formData.get("page"))) || 1));
  const newest = formData.get("sort") === "newest";
  const found = await fetchOpenAlexCitations(targetDoi, direction, 15, page, newest);
  if (!found.ok) return { message: found.error };

  const existing = await db
    .select({
      doi: libraryReferences.doi,
      title: libraryReferences.title,
      year: libraryReferences.year,
    })
    .from(reviewStudies)
    .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
    .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)));

  await logActivity({
    tenantId: ctx.tenant.id,
    actorId: ctx.user.id,
    entityType: "review",
    entityId: review.id,
    groupId: review.groupId,
    action: `searched OpenAlex ${direction} citations for ${found.doi}, page ${page}, ${newest ? "newest" : "most cited"}, ${found.total} results`,
  });
  const dedup = planStudyDeduplication(found.records, existing);
  return {
    direction,
    seedStudyId: validatedSeedId,
    seedDoi: found.doi,
    page,
    total: found.total,
    items: dedup.items.map((item) => ({
      ...item.entry,
      duplicateReason: item.duplicateReason,
    })),
    success:
      found.records.length === 0
        ? "No citations found for that DOI."
        : `Found ${found.records.length} (${dedup.fresh.length} new, ${dedup.duplicateCount} duplicate).`,
  };
}

export async function importOpenAlexCitations(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const limit = await rateLimit("reviewImport", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message };

  const direction: CitationDirection =
    String(formData.get("direction") ?? "backward") === "forward" ? "forward" : "backward";
  const pool = String(formData.get("pool") ?? "formal") === "exploratory" ? "exploratory" : "formal";
  if (pool === "formal" && !review.protocolLockedAt) return { message: "Lock the protocol before formal import." };
  const rawSeedId = String(formData.get("seedStudyId") ?? "").trim();
  let seededFromStudyId: string | null = null;
  if (rawSeedId) {
    if (!(await validateReviewStudyLink(ctx.tenant.id, review.id, rawSeedId))) {
      return { message: "Seed study does not belong to this review." };
    }
    seededFromStudyId = rawSeedId;
  }

  const OpenAlexRecordSchema = z.object({
    citationKey: z.string().max(120).optional(),
    entryType: z.string().max(40).optional(),
    title: z.string().trim().min(1).max(500),
    authors: z.string().max(2000).nullable().optional(),
    year: z.number().int().min(1000).max(2100).nullable().optional(),
    venue: z.string().max(500).nullable().optional(),
    volume: z.string().max(50).nullable().optional(),
    pages: z.string().max(50).nullable().optional(),
    doi: z.string().max(250).nullable().optional(),
    url: z.string().max(1000).nullable().optional(),
    abstract: z.string().max(5000).nullable().optional(),
  });

  let parsedEntries: ImportedRecord[] = [];
  try {
    const rawJson = String(formData.get("recordsJson") ?? "[]");
    if (rawJson.length > MAX_IMPORT_BYTES) return { message: "Payload too large." };
    const arr = JSON.parse(rawJson);
    if (!Array.isArray(arr)) return { message: "Invalid citation payload." };
    const validated: ImportedRecord[] = [];
    for (const rawItem of arr.slice(0, 25)) {
      const parsed = OpenAlexRecordSchema.safeParse(rawItem);
      if (!parsed.success) continue;
      const item = parsed.data;
      const entryType: ReferenceType = (REFERENCE_TYPES as readonly string[]).includes(item.entryType ?? "")
        ? (item.entryType as ReferenceType)
        : "article";
      const safeDoi = normalizeDoi(item.doi);
      const rawUrl = item.url?.trim() ?? "";
      const safeUrl = /^https?:\/\/\S+$/i.test(rawUrl) ? rawUrl : safeDoi ? `https://doi.org/${safeDoi}` : null;
      const citationKey =
        cleanCitationKey(item.citationKey ?? "") || makeCitationKey(item.authors ?? null, item.year ?? null, item.title);
      const rec: ImportedRecord = {
        citationKey,
        entryType,
        title: item.title,
        authors: item.authors?.trim() || null,
        year: item.year ?? null,
        venue: item.venue?.trim() || null,
        volume: item.volume?.trim() || null,
        pages: item.pages?.trim() || null,
        doi: safeDoi,
        url: safeUrl,
        abstract: item.abstract?.trim() || null,
        bibtexRaw: "",
      };
      rec.bibtexRaw = toBibtexFile([rec]).slice(0, 20_000);
      validated.push(rec);
    }
    parsedEntries = validated;
  } catch {
    return { message: "Invalid citation payload." };
  }

  const selectedIndexes = formData
    .getAll("selectedIndexes")
    .map((v) => Number.parseInt(String(v), 10))
    .filter((n) => Number.isInteger(n) && n >= 0 && n < parsedEntries.length);

  const chosen = [...new Set(selectedIndexes)].map((i) => parsedEntries[i]).filter((r) => r && r.title);
  if (chosen.length === 0) return { message: "Select at least one new citation to import." };

  const importedCount = await db.transaction(async (tx) => {
    const existingRefs = await tx
      .select({
        id: libraryReferences.id,
        citationKey: libraryReferences.citationKey,
        doi: libraryReferences.doi,
        title: libraryReferences.title,
        year: libraryReferences.year,
      })
      .from(libraryReferences)
      .where(and(eq(libraryReferences.tenantId, ctx.tenant.id), eq(libraryReferences.groupId, review.groupId)));

    const existingStudies = await tx
      .select({
        doi: libraryReferences.doi,
        title: libraryReferences.title,
        year: libraryReferences.year,
      })
      .from(reviewStudies)
      .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
      .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)));

    const dedup = planStudyDeduplication(chosen, existingStudies);
    if (dedup.fresh.length === 0) return 0;

    const takenKeys = new Set(existingRefs.map((r) => r.citationKey.toLowerCase()));
    const refByDoi = new Map<string, string>();
    for (const r of existingRefs) {
      const nd = normalizeDoi(r.doi)?.toLowerCase();
      if (nd) refByDoi.set(nd, r.id);
    }
    const codes = await nextPaperCodes(review.id, dedup.fresh.length, tx);

    let inserted = 0;
    for (let i = 0; i < dedup.fresh.length; i++) {
      const rec = dedup.fresh[i];
      const normDoi = rec.doi ? normalizeDoi(rec.doi) : null;
      let refId = normDoi ? refByDoi.get(normDoi.toLowerCase()) : undefined;

      if (!refId) {
        const key = allocateLocalKey(takenKeys, rec.citationKey || makeCitationKey(rec.authors, rec.year, rec.title));
        const bibtexRaw = toBibtexFile([{ ...rec, citationKey: key, doi: normDoi }]).slice(0, 20_000);
        const [newRef] = await tx
          .insert(libraryReferences)
          .values({
            tenantId: ctx.tenant.id,
            groupId: review.groupId,
            citationKey: key,
            entryType: rec.entryType,
            title: rec.title,
            authors: rec.authors,
            year: rec.year,
            venue: rec.venue,
            volume: rec.volume,
            pages: rec.pages,
            doi: normDoi,
            url: rec.url,
            bibtexRaw,
            addedById: ctx.user.id,
          })
          .returning({ id: libraryReferences.id });
        refId = newRef.id;
        if (normDoi) refByDoi.set(normDoi.toLowerCase(), refId);
      }

      const [created] = await tx
        .insert(reviewStudies)
        .values({
          tenantId: ctx.tenant.id,
          reviewId: review.id,
          referenceId: refId,
          paperCode: codes[i],
          pool,
          discoveryMethod: direction === "backward" ? "backward_citation" : "forward_citation",
          seededFromStudyId,
          isPrimary: true,
          isReview: false,
          isFoundational: false,
          abstract: rec.abstract?.slice(0, 4000) ?? null,
          readingStatus: pool === "exploratory" ? "background_only" : "not_screened",
          finalDecision: pool === "exploratory" ? "background_only" : "pending",
          addedById: ctx.user.id,
        })
        .onConflictDoNothing()
        .returning({ id: reviewStudies.id });
      if (created) inserted += 1;
    }

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `imported ${inserted} OpenAlex ${direction} citation${inserted === 1 ? "" : "s"}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return inserted;
  });

  refreshAll(ctx.basePath, review.id, review.groupId);
  return {
    success:
      importedCount > 0
        ? `Imported ${importedCount} citation${importedCount === 1 ? "" : "s"} via OpenAlex.`
        : "All selected citations were already in this review.",
  };
}

export async function editSearch(fd: FormData): Promise<FormState> {
  const result = await addReviewSearch(undefined, fd);
  if (result?.errors) return { message: Object.values(result.errors).flat().join(" ") };
  return result;
}
export async function findDoi(tenantSlug: string, reviewId: string, doi: string) {
  const { ctx } = await loadReview(tenantSlug, reviewId);
  const limit = await rateLimit("doiLookup", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { error: limit.message };
  const res = await lookupDoi(doi);
  if (!res.ok) return { error: res.error };
  return { text: toBibtexFile([res.result]) };
}

export async function changePool(fd: FormData): Promise<FormState> {
  const {
    ctx,
    access: { review },
  } = await requireReviewAccess(fd, { requireManager: true });
  const ids = new Set(fd.getAll("poolStudy").map(String));
  if (!ids.size || ids.size > 50) return { message: "Select 1–50 studies." };
  const formal = fd.get("targetPool") === "formal";
  if (formal && !review.protocolLockedAt) return { message: "Lock the protocol before promotion." };
  const count = await db.transaction(async (tx) => {
    let changed = 0;
    for (const id of ids) {
      const guard = and(
        eq(reviewStudies.id, id),
        eq(reviewStudies.reviewId, review.id),
        eq(reviewStudies.tenantId, ctx.tenant.id),
        eq(reviewStudies.pool, formal ? "exploratory" : "formal"),
        eq(reviewStudies.screeningStage, "title_abstract"),
        eq(reviewStudies.finalDecision, formal ? "background_only" : "pending"),
      );
      const [vote] = await tx
        .select({ id: reviewScreeningVotes.id })
        .from(reviewScreeningVotes)
        .where(and(eq(reviewScreeningVotes.studyId, id), eq(reviewScreeningVotes.reviewId, review.id)))
        .limit(1);
      if (vote) continue;
      const rows = await tx
        .update(reviewStudies)
        .set({
          pool: formal ? "formal" : "exploratory",
          finalDecision: formal ? "pending" : "background_only",
          readingStatus: formal ? "not_screened" : "background_only",
        })
        .where(guard)
        .returning({ id: reviewStudies.id });
      changed += rows.length;
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
        action: `moved ${changed} studies to the ${formal ? "formal" : "exploratory"} pool`,
      },
      tx,
    );
    return changed;
  });
  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: `Moved ${count} of ${ids.size} studies. Screened or unchanged studies were skipped.` };
}
