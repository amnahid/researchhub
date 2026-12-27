import { and, count, desc, eq, isNull, sum, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { zoteroFiles as files } from "@/db/schema";
import { sha256 } from "@/lib/crypto";
import { storageReady, connector, storageScope, QUOTA, PART } from "@/lib/zotero";
import { getCurrentUser, gateError } from "@/lib/auth";
import { saveFile, readFile, deleteFile } from "@/lib/storage";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";

const fail = (status: number, error: string) => Response.json({ error }, { status });
const missing = () => fail(404, "File unavailable");
const limited = async (owner: string) => {
  if (!storageReady()) return fail(503, "Private storage unavailable");
  const limit = await rateLimit("zotero", owner, owner);
  return limit.ok ? null : tooManyRequests(limit);
};
const metadata = z.object({
  name: z.string().max(180),
  size: z
    .number()
    .int()
    .positive()
    .max(128 * 1024 * 1024),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
type Scope = NonNullable<Awaited<ReturnType<typeof connector>>>;
function owned(auth: Scope) {
  return and(eq(files.owner, auth.owner), auth.groupId ? eq(files.groupId, auth.groupId) : isNull(files.groupId));
}
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const id = params.get("id");
  const auth = await connector(req);
  if (!id) {
    if (!auth) return fail(401, "Connector key required");
    const limit = await limited(auth.owner);
    if (limit) return limit;
    const entries = await db
      .select({ id: files.id, name: files.name, size: files.size, digest: files.digest, received: files.received })
      .from(files)
      .where(owned(auth))
      .orderBy(desc(files.createdAt), desc(sql`rowid`));
    return Response.json(
      { part: PART, path: auth.path, folder: sha256(auth.owner).slice(0, 20), group: !!auth.groupId, entries },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const [file] = await db
    .select()
    .from(files)
    .where(and(eq(files.id, id), eq(files.size, files.received)));
  if (!file) return missing();
  if (auth) {
    if (auth.owner !== file.owner || auth.groupId !== file.groupId) return missing();
  } else {
    const user = await getCurrentUser();
    if (!user || gateError(user)) return missing();
    if (file.groupId ? !(await storageScope(user.id, file.groupId)) : user.id !== file.owner) return missing();
  }
  const index = Number(params.get("part"));
  if (!Number.isInteger(index) || !file.parts[index]) return missing();
  const result = await readFile(file.parts[index]);
  if (!result) return missing();
  return new Response(result.stream, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": "attachment",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(req: Request) {
  const auth = await connector(req);
  if (!auth) return fail(401, "Connector key required");
  const limit = await limited(auth.owner);
  if (limit) return limit;
  if (Number(req.headers.get("content-length") ?? Infinity) > 2048) return fail(413, "Invalid metadata");
  const parsed = metadata.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(400, "Invalid metadata or file exceeds 128 MiB");
  const { name, size, digest } = parsed.data;
  if (
    auth.groupId
      ? !name.toLowerCase().endsWith(".pdf") || /[\\/]/.test(name) || Array.from(name).some((c) => c.charCodeAt(0) < 32)
      : !/^([A-Z0-9]{8}\.(zip|prop)|lastsync(\.txt)?)$/.test(name)
  )
    return fail(400, "Wrong file type for connector scope");
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(files)
      .where(and(owned(auth), eq(files.name, name)))
      .orderBy(desc(files.createdAt), desc(sql`rowid`))
      .limit(1);
    if (existing && existing.digest === digest && existing.size === size)
      return Response.json({ id: existing.id, received: existing.received });
    const [usage] = await tx
      .select({ bytes: sum(files.size), count: count() })
      .from(files)
      .where(eq(files.owner, auth.owner));
    if (!Number.isFinite(QUOTA) || Number(usage.bytes) + size > QUOTA || usage.count >= 30000)
      return fail(413, "ResearchHub storage quota reached. Remove old backups.");
    const [row] = await tx
      .insert(files)
      .values({ name, size, digest, groupId: auth.groupId, owner: auth.owner })
      .returning({ id: files.id, received: files.received });
    return Response.json(row);
  });
}

export async function PUT(req: Request) {
  const auth = await connector(req);
  if (!auth) return fail(401, "Connector key required");
  const limit = await limited(auth.owner);
  if (limit) return limit;
  const params = new URL(req.url).searchParams;
  const [file] = await db
    .select()
    .from(files)
    .where(and(owned(auth), eq(files.id, params.get("id") ?? "")));
  if (!file) return missing();
  if (file.size === file.received || params.get("offset") !== String(file.received))
    return fail(409, "Recheck upload position");
  const length = Math.min(PART, file.size - file.received);
  if (Number(req.headers.get("content-length")) !== length) return fail(400, "Incorrect part length");
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length !== length) return fail(400, "Truncated part");
  if (auth.groupId && !file.received && new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-")
    return fail(400, "Expected a PDF");
  const key = "zotero/" + file.id + "/" + crypto.randomUUID();
  await saveFile(key, bytes, "application/octet-stream");
  const [saved] = await db
    .update(files)
    .set({ parts: [...file.parts, key], received: file.received + length })
    .where(and(eq(files.id, file.id), eq(files.received, file.received)))
    .returning({ received: files.received });
  if (!saved) {
    await deleteFile(key);
    return fail(409, "Recheck upload position");
  }
  return Response.json(saved);
}
