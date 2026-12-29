"use server";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { personalPapers as papers, readerNotes as notes } from "@/db/schema";
import { rateLimit } from "@/lib/rate-limit";
import { requireTenantAccess } from "@/lib/tenant";
import { type Item, reconcile, zoteroClient, noteText, noteHtml } from "@/lib/zotero-item";

export type SyncResult = {
  message?: string;
  success?: string;
  conflicts?: { name: string; local: string; remote: string }[];
};
export async function syncItem(
  slug: string,
  actor: string,
  id: string,
  revision: number,
  fd: FormData,
): Promise<SyncResult> {
  const ctx = await requireTenantAccess(slug);
  const owner = ctx.user.id,
    tenantId = ctx.tenant.id;
  const field = (name: string) => String(fd.get(name) ?? "").trim();
  const stale = { message: "The item changed. Reload before syncing again." };
  if (owner !== actor) return stale;
  if (!(await rateLimit("zoteroItem", owner, owner, { tenantId })).ok)
    return { message: "Too many Zotero syncs. Try again later." };
  const [paper] = id
    ? await db
        .select()
        .from(papers)
        .where(and(eq(papers.id, id), eq(papers.owner, owner), eq(papers.tenantId, tenantId)))
    : [];
  if (id && (!paper?.remote || paper.revision !== revision)) return stale;
  const remote = paper?.remote ?? field("library") + "/" + field("number") + "/items/" + field("key").toUpperCase();
  if (!/^(users|groups)\/[1-9]\d{0,14}\/items\/[A-Z0-9]{8}$/.test(remote) || !field("token"))
    return { message: "Check the library ID, item key and API key." };
  const library = remote.slice(0, -8);
  const request = zoteroClient(field("token"), AbortSignal.timeout(20000));
  let saved = "";
  try {
    const item: Item = await request(remote);
    if (
      item.key !== remote.slice(-8) ||
      !item.data.title?.trim() ||
      item.data.parentItem ||
      ["attachment", "annotation", "note"].includes(item.data.itemType) ||
      !Number.isSafeInteger(item.version)
    )
      return { message: "Choose a top-level bibliographic item." };
    if (!id) {
      const [existing] = await db
        .select()
        .from(papers)
        .where(and(eq(papers.tenantId, tenantId), eq(papers.owner, owner), eq(papers.remote, remote)));
      if (existing) return { message: "Already imported. Open this reference in Only me to sync changes." };
    }
    const children: Item[] = await request(remote + "/children?itemType=note&limit=26");
    if (children.length > 25) return { message: "The sync pilot supports up to 25 child notes per item." };
    const current = id
      ? await db
          .select()
          .from(notes)
          .where(and(eq(notes.tenantId, tenantId), eq(notes.owner, owner), eq(notes.paper, "private:" + id)))
      : [];
    const conflicts: NonNullable<SyncResult["conflicts"]> = [];
    const writes: { path: string; version: number; data: Record<string, string> }[] = [];
    function merge(name: string, base: string, local: string, value: string) {
      const result = reconcile(base, local, value, field(name));
      if (result === null) conflicts.push({ name, local, remote: value });
      return result ?? value;
    }
    const title = item.data.title.trim(),
      doi = item.data.DOI ?? "";
    const baseline = { title, doi, version: String(item.version) };
    const patch: Record<string, string> = {};
    if (paper) {
      if (!field("title") || field("title").length > 1000 || field("doi").length > 255)
        return { message: "Check the title and DOI." };
      baseline.title = merge("title-" + item.version, paper.baseline?.title ?? "", field("title"), title);
      baseline.doi = merge("doi-" + item.version, paper.baseline?.doi ?? "", field("doi"), doi);
      if (baseline.title !== title) patch.title = baseline.title;
      if (baseline.doi !== doi) patch.DOI = baseline.doi;
      if (Object.keys(patch).length) writes.push({ path: remote, version: item.version, data: patch });
    }
    const updates: { local: typeof notes.$inferSelect | undefined; remote: string; body: string; baseline: string }[] =
      [];
    for (const child of children) {
      if (
        child.data.parentItem !== item.key ||
        child.data.itemType !== "note" ||
        !Number.isSafeInteger(child.version) ||
        !/^[A-Z0-9]{8}$/.test(child.key)
      )
        throw Error("invalid");
      const path = library + child.key;
      const local = current.find((n) => n.remote === path);
      const html = child.data.note ?? "";
      const value = noteText(html);
      if (value.length > 8000) return { message: "A Zotero note exceeds the pilot limit of 8,000 characters." };
      if (!local && !value) continue;
      const push = local && field("push-" + local.id) === String(local.revision);
      if (local && field("push-" + local.id) && !push) return stale;
      if (local && local.body !== noteText(local.baseline ?? "") && !push) continue;
      let body = value;
      if (local && push) {
        const name = "note-" + child.key + "-" + child.version + "-" + local.revision;
        if (html !== local.baseline && value === noteText(local.baseline ?? "") && local.body !== value) {
          if (!field(name)) conflicts.push({ name, local: local.body, remote: value });
          if (field(name) === "local") body = local.body;
        } else body = merge(name, noteText(local.baseline ?? ""), local.body, value);
      }
      const next = body === value ? html : noteHtml(body);
      if (next !== html) writes.push({ path, version: child.version, data: { note: next } });
      updates.push({ local, remote: path, body, baseline: next });
    }
    if (conflicts.length)
      return { message: "Choose which edits to keep, then submit again with your API key.", conflicts };
    if (writes.length && !field("confirm")) return { message: "Confirm writing to Zotero before sending edits." };
    for (const write of writes) await request(write.path, write);
    const values = {
      owner,
      tenantId,
      remote,
      baseline,
      title: baseline.title,
      doi: baseline.doi || null,
      authors:
        item.data.creators?.map((c) => c.name || [c.firstName, c.lastName].filter(Boolean).join(" ")).join(", ") ||
        null,
      year: Number(item.data.date?.match(/\b\d{4}\b/)?.[0]) || null,
      venue: item.data.publicationTitle || null,
    };
    saved = await db.transaction(async (tx) => {
      const [row] = paper
        ? await tx
            .update(papers)
            .set({ ...values, revision: revision + 1 })
            .where(
              and(
                eq(papers.id, id),
                eq(papers.revision, revision),
                eq(papers.owner, owner),
                eq(papers.tenantId, tenantId),
              ),
            )
            .returning()
        : await tx.insert(papers).values(values).returning();
      if (!row) throw Error("stale");
      for (const { local, ...data } of updates) {
        if (!local)
          await tx.insert(notes).values({
            ...data,
            tenantId,
            owner,
            paper: "private:" + row.id,
            kind: "note",
            page: 1,
            version: "",
            quote: "",
          });
        else if (local.baseline !== data.baseline || local.body !== data.body) {
          const changed = await tx
            .update(notes)
            .set({ ...data, revision: local.revision + 1 })
            .where(and(eq(notes.id, local.id), eq(notes.revision, local.revision)))
            .returning();
          if (!changed.length) throw Error("stale");
        }
      }
      return row.id;
    });
  } catch (e) {
    if (e instanceof Error && ["412", "stale"].includes(e.message)) return stale;
    return { message: "Sync incomplete. Check access and retry. Earlier edits may already be in Zotero." };
  }
  revalidatePath(ctx.basePath + "/library");
  if (!id) redirect(ctx.basePath + "/library/" + saved);
  revalidatePath(ctx.basePath + "/library/" + saved);
  return { success: "Reference synced. Unselected local note edits remain private." };
}
