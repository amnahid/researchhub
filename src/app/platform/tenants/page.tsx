import Link from "next/link";
import { and, asc, count, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { tenantMemberships, tenants, users } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/auth";
import { contains } from "@/lib/search";
import { getPlatformSettingsCached, getPrimaryTenantCached } from "@/lib/tenant";
import { timezoneOptions } from "@/lib/timezones";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SearchBox } from "@/components/search-box";
import { Card, EmptyState, PageHeader, cn, formatDate } from "@/components/ui";
import { setTenantStatus } from "./actions";
import { CreateTenantForm } from "./create-tenant-form";
import { TenantRowControls } from "./tenant-row-controls";

export const metadata = { title: "Workspaces" };

export default async function PlatformTenantsPage(props: PageProps<"/platform/tenants">) {
  const admin = await requireSuperAdmin();
  const q = textParam((await props.searchParams).q);

  const [allTenants, memberCounts, adminCounts, myMemberships, activeTotalRows, settings, primary] =
    await Promise.all([
      db
        .select()
        .from(tenants)
        .where(q ? or(contains(tenants.name, q), contains(tenants.slug, q)) : undefined)
        .orderBy(asc(tenants.name)),
      db
        .select({ tenantId: tenantMemberships.tenantId, n: count() })
        .from(tenantMemberships)
        .innerJoin(users, eq(tenantMemberships.userId, users.id))
        .where(and(eq(tenantMemberships.disabled, false), eq(users.disabled, false)))
        .groupBy(tenantMemberships.tenantId),
      db
        .select({ tenantId: tenantMemberships.tenantId, n: count() })
        .from(tenantMemberships)
        .innerJoin(users, eq(tenantMemberships.userId, users.id))
        .where(
          and(
            eq(tenantMemberships.disabled, false),
            eq(users.disabled, false),
            eq(tenantMemberships.role, "admin"),
          ),
        )
        .groupBy(tenantMemberships.tenantId),
      db
        .select({ tenantId: tenantMemberships.tenantId, role: tenantMemberships.role })
        .from(tenantMemberships)
        .where(and(eq(tenantMemberships.userId, admin.id), eq(tenantMemberships.disabled, false))),
      db.select({ n: count() }).from(tenants).where(eq(tenants.status, "active")),
      getPlatformSettingsCached(),
      getPrimaryTenantCached(),
    ]);

  const countByTenant = new Map(memberCounts.map((r) => [r.tenantId, r.n]));
  const adminCountByTenant = new Map(adminCounts.map((r) => [r.tenantId, r.n]));
  const myRoleByTenant = new Map(myMemberships.map((r) => [r.tenantId, r.role]));
  const activeTotal = activeTotalRows[0]?.n ?? 0;

  return (
    <>
      <PageHeader title="Workspaces" description="Provision, edit, suspend, or delete tenant workspaces." />

      {!settings.multiTenantEnabled && (
        <div role="status" className="mb-6 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200 ring-inset">
          <strong>Single-tenant mode is active</strong> — only{" "}
          {primary ? (
            <>
              <strong>{primary.name}</strong> (<code>/t/{primary.slug}</code>)
            </>
          ) : (
            "the primary workspace"
          )}{" "}
          is accessible to users. Secondary workspaces are paused without data loss.{" "}
          <Link href="/platform" className="font-medium underline">
            Change on Platform overview
          </Link>
        </div>
      )}

      {settings.multiTenantEnabled && (
        <Card className="mb-6">
          <h2 className="mb-4 font-semibold text-slate-900">Create a workspace</h2>
          <CreateTenantForm />
        </Card>
      )}

      <div className="mb-4 max-w-sm">
        <SearchBox label="Search workspaces" placeholder="Search by name or slug" />
      </div>

      {allTenants.length === 0 ? (
        <EmptyState>{q ? `No workspaces match "${q}".` : "No workspaces yet."}</EmptyState>
      ) : (
        <Card className="overflow-x-auto" padding="p-0">
          <table className="w-full min-w-[780px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">Workspace</th>
                <th className="px-4 py-3 font-medium">Members</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Created</th>
                <th className="px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {allTenants.map((t) => {
                const isPrimary = !settings.multiTenantEnabled && primary?.id === t.id;
                const isPausedByMode = !settings.multiTenantEnabled && primary?.id !== t.id && t.status === "active";
                const isLastActive = t.status === "active" && activeTotal <= 1;
                const myRole = myRoleByTenant.get(t.id);
                const adminsCount = adminCountByTenant.get(t.id) ?? 0;

                return (
                  <tr key={t.id} className="align-top">
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-900">{t.name}</span>
                        {isPrimary && (
                          <span className="inline-flex rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200 ring-inset">
                            Primary
                          </span>
                        )}
                        {isPausedByMode && (
                          <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200 ring-inset">
                            Paused (single-tenant)
                          </span>
                        )}
                        {adminsCount === 0 && (
                          <span className="inline-flex rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200 ring-inset">
                            No admin
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span>/t/{t.slug}</span>
                        <span>· {t.timezone}</span>
                        {myRole && t.status === "active" && (
                          <Link href={`/t/${t.slug}/dashboard`} className="font-medium text-indigo-600 hover:underline">
                            Open →
                          </Link>
                        )}
                        {myRole === "admin" && t.status === "active" && (
                          <Link href={`/t/${t.slug}/admin/settings`} className="text-slate-600 hover:underline">
                            Settings
                          </Link>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600 tabular-nums">
                      <div>{countByTenant.get(t.id) ?? 0}</div>
                      <div className="text-xs text-slate-400">
                        {adminsCount} admin{adminsCount === 1 ? "" : "s"}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          "inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
                          t.status === "active"
                            ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                            : "bg-rose-50 text-rose-700 ring-rose-200",
                        )}
                      >
                        {t.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{formatDate(t.createdAt)}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-start gap-2">
                        <TenantRowControls
                          tenant={{
                            id: t.id,
                            slug: t.slug,
                            name: t.name,
                            description: t.description ?? "",
                            timezone: t.timezone,
                          }}
                          timezones={timezoneOptions(t.timezone)}
                          canDelete={!isPrimary && !isLastActive}
                        />
                        {isPrimary ? (
                          <span className="self-center text-xs text-slate-500">Protected while primary</span>
                        ) : isLastActive ? (
                          <span className="self-center text-xs text-slate-500">Last active</span>
                        ) : (
                          <ActionForm action={setTenantStatus}>
                            <input type="hidden" name="tenantId" value={t.id} />
                            <input type="hidden" name="status" value={t.status === "active" ? "suspended" : "active"} />
                            <ConfirmButton
                              variant="secondary"
                              className={cn("px-3 py-1.5 text-xs", t.status === "active" ? "text-rose-700" : "text-emerald-700")}
                              message={
                                t.status === "active"
                                  ? `Suspend ${t.name}? Members will immediately lose access to /t/${t.slug} and its APIs.`
                                  : `Reactivate ${t.name}?`
                              }
                            >
                              {t.status === "active" ? "Suspend" : "Reactivate"}
                            </ConfirmButton>
                          </ActionForm>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
