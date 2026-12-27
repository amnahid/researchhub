import { and, desc, eq, isNull, sum } from "drizzle-orm";
import { notFound } from "next/navigation";
import Link from "next/link";
import { db } from "@/db";
import { zoteroKeys as keys, zoteroFiles as files } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { storageReady, PART, QUOTA, storageScope } from "@/lib/zotero";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Card, PageHeader } from "@/components/ui";
import { removeBackup } from "./actions";
import { Keys, Download } from "./controls";

export async function ZoteroStorage({
  groupId = null,
  file,
  page = 1,
}: {
  groupId?: string | null;
  file?: string;
  page?: number;
}) {
  const user = await requireUser();
  const access = await storageScope(user.id, groupId);
  if (!access) notFound();
  const scope = groupId ?? "";
  const [key] = await db
    .select({ expires: keys.expires })
    .from(keys)
    .where(and(eq(keys.owner, user.id), eq(keys.scope, scope), eq(keys.sessionVersion, user.sessionVersion)));
  const active = !!key && key.expires > new Date();
  const [usage] = await db
    .select({ used: sum(files.size) })
    .from(files)
    .where(eq(files.owner, user.id));
  const current = Number.isSafeInteger(page) && page > 0 && page <= 100000 ? page : 1;
  const rows = await db
    .select()
    .from(files)
    .where(
      and(
        groupId ? eq(files.groupId, groupId) : and(isNull(files.groupId), eq(files.owner, user.id)),
        file ? eq(files.id, file) : undefined,
      ),
    )
    .orderBy(desc(files.createdAt), desc(files.id))
    .limit(26)
    .offset(file ? 0 : (current - 1) * 25);
  if (file && !rows.length) notFound();
  return (
    <>
      <PageHeader
        title={groupId ? "Zotero group PDFs" : "Zotero storage"}
        description={
          groupId
            ? "Only ResearchHub group members with library access can open these links."
            : "Personal attachment backups are private to your account."
        }
        actions={
          <Link
            className="text-sm text-indigo-700 underline"
            href={file ? access.path : access.path.replace(/\/zotero$/, "")}
          >
            ← {file ? "All files" : groupId ? "Group library" : "My account"}
          </Link>
        }
      />
      {!file && access.canAdd && (
        <Card className="mb-5 space-y-4 text-sm">
          <h2 className="font-semibold">{groupId ? "Share a PDF with this group" : "Connect Google Drive and Zotero"}</h2>
          <p>
            {groupId
              ? "Use the connector’s share command with a group key and a PDF. Attach the resulting URL to your Zotero group item. Native Zotero group syncing cannot use WebDAV."
              : "Run the local connector on each computer. It serves your Google Drive folder over WebDAV and saves versioned copies here. Keep Zotero data sync enabled. Never place the Zotero database itself in Drive."}
          </p>
          <div className="flex flex-wrap gap-4">
            <a className="font-medium text-indigo-700 underline" href="/zotero-setup.txt">
              Setup instructions
            </a>
            <a download className="font-medium text-indigo-700 underline" href="/researchhub-zotero.mjs">
              Download connector
            </a>
          </div>
          <p>
            {active ? "Key expires " + key.expires.toISOString().slice(0, 10) : "No active connector key"}. Keys expire after
            90 days.{" "}
            {groupId
              ? "This key only manages uploads you make to this group."
              : "This key can read and upload personal backups."}
          </p>
          {!storageReady() && (
            <p role="alert">
              Private storage unavailable. Ask the site administrator to connect private Vercel Blob storage.
            </p>
          )}
          {(storageReady() || active) && <Keys scope={scope} active={active} />}
          <p className="text-xs text-slate-600">
            Your uploads across all libraries use {(Number(usage.used) / 1048576).toFixed(1)} of {QUOTA / 1048576} MiB. Each
            file can be up to 128 MiB.
          </p>
        </Card>
      )}
      <Card>
        <h2 className="font-semibold">{groupId ? "Shared PDFs" : "Backup history"}</h2>
        {!rows.length && <p className="mt-2 text-sm">No files here yet.</p>}
        {rows.slice(0, 25).map((row) => (
          <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 py-3">
            <div className="min-w-0">
              <strong className="break-all text-sm">{row.name}</strong>
              <p className="text-xs text-slate-600">
                {row.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC · {row.size.toLocaleString("en-US")} bytes
              </p>
              {row.size === row.received ? (
                <Download
                  id={row.id}
                  name={row.name}
                  digest={row.digest}
                  size={row.size}
                  part={PART}
                  link={groupId ? access.path + "?file=" + row.id : undefined}
                />
              ) : (
                <p className="text-sm">Incomplete upload</p>
              )}
            </div>
            {(row.owner === user.id || access.canManage) && (
              <ActionForm action={removeBackup}>
                <input type="hidden" name="scope" value={scope} />
                <input type="hidden" name="id" value={row.id} />
                <ConfirmButton
                  variant="danger"
                  message="Remove this ResearchHub copy permanently? Any links to it will stop working. Google Drive is unchanged."
                >
                  Remove
                </ConfirmButton>
              </ActionForm>
            )}
          </div>
        ))}
        {!file && (
          <div className="mt-3 flex gap-3 text-sm text-indigo-700">
            {current > 1 && <Link href={access.path + "?page=" + (current - 1)}>Previous</Link>}
            {rows.length > 25 && <Link href={access.path + "?page=" + (current + 1)}>Next</Link>}
          </div>
        )}
      </Card>
    </>
  );
}
