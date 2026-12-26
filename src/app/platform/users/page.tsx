import { asc, count, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { tenantMemberships, users } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/auth";
import { contains } from "@/lib/search";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SearchBox } from "@/components/search-box";
import { Card, EmptyState, PageHeader, formatDate } from "@/components/ui";
import {
  markGlobalEmailVerified,
  resetGlobalUserTwoStep,
  setGlobalUserDisabled,
  setSuperAdmin,
} from "./actions";
import { ResetPasswordButton } from "./reset-password";

export const metadata = { title: "Global users" };

export default async function PlatformUsersPage(props: PageProps<"/platform/users">) {
  const admin = await requireSuperAdmin();
  const q = textParam((await props.searchParams).q);

  const [all, membershipCounts] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        isSuperAdmin: users.isSuperAdmin,
        disabled: users.disabled,
        mustChangePassword: users.mustChangePassword,
        emailVerifiedAt: users.emailVerifiedAt,
        totpEnabledAt: users.totpEnabledAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(q ? or(contains(users.name, q), contains(users.email, q)) : undefined)
      .orderBy(asc(users.name)),
    db
      .select({ userId: tenantMemberships.userId, n: count() })
      .from(tenantMemberships)
      .where(eq(tenantMemberships.disabled, false))
      .groupBy(tenantMemberships.userId),
  ]);
  const wsCount = new Map(membershipCounts.map((r) => [r.userId, r.n]));

  return (
    <>
      <PageHeader
        title="Global users"
        description="Manage platform-wide accounts, global suspensions, password resets, 2FA resets, and super-admin access."
      />
      <div className="mb-4 max-w-sm">
        <SearchBox label="Search users" placeholder="Search by name or email" />
      </div>
      {all.length === 0 ? (
        <EmptyState>No users match &quot;{q}&quot;.</EmptyState>
      ) : (
        <Card className="relative overflow-x-auto" padding="p-0">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">User</th>
                <th className="px-4 py-3 font-medium">Workspaces</th>
                <th className="px-4 py-3 font-medium">Joined</th>
                <th className="px-4 py-3 font-medium">Platform role</th>
                <th className="px-4 py-3 font-medium">Account controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {all.map((u) => (
                <tr key={u.id} className={u.disabled ? "bg-slate-50" : undefined}>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{u.name}</span>
                      {u.isSuperAdmin && (
                        <span className="inline-flex rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200 ring-inset">
                          Super-admin
                        </span>
                      )}
                      {u.disabled && (
                        <span className="inline-flex rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200 ring-inset">
                          Disabled
                        </span>
                      )}
                      {u.mustChangePassword && (
                        <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200 ring-inset">
                          Must change password
                        </span>
                      )}
                      {!u.emailVerifiedAt && (
                        <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200 ring-inset">
                          Email unverified
                        </span>
                      )}
                      {u.totpEnabledAt && (
                        <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200 ring-inset">
                          2FA on
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">{u.email}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-600 tabular-nums">{wsCount.get(u.id) ?? 0}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDate(u.createdAt)}</td>
                  <td className="px-4 py-3">
                    {u.id === admin.id ? (
                      <span className="text-xs text-slate-500">You</span>
                    ) : (
                      <ActionForm action={setSuperAdmin}>
                        <input type="hidden" name="userId" value={u.id} />
                        <input type="hidden" name="isSuperAdmin" value={u.isSuperAdmin ? "false" : "true"} />
                        <ConfirmButton
                          variant="secondary"
                          className="px-2.5 py-1 text-xs"
                          message={
                            u.isSuperAdmin
                              ? `Remove super-admin privileges from ${u.name}?`
                              : `Grant platform super-admin privileges to ${u.name}?`
                          }
                        >
                          {u.isSuperAdmin ? "Remove super-admin" : "Make super-admin"}
                        </ConfirmButton>
                      </ActionForm>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {u.id === admin.id ? (
                      <span className="text-xs text-slate-400">—</span>
                    ) : (
                      <div className="flex flex-wrap items-start gap-2">
                        <ActionForm action={setGlobalUserDisabled}>
                          <input type="hidden" name="userId" value={u.id} />
                          <input type="hidden" name="disabled" value={u.disabled ? "false" : "true"} />
                          <ConfirmButton
                            variant="secondary"
                            className={`px-2.5 py-1 text-xs ${u.disabled ? "text-emerald-700" : "text-rose-700"}`}
                            message={u.disabled ? `Re-enable ${u.name}'s global account?` : `Disable ${u.name} globally across all workspaces?`}
                          >
                            {u.disabled ? "Enable" : "Disable"}
                          </ConfirmButton>
                        </ActionForm>
                        <ResetPasswordButton userId={u.id} name={u.name} />
                        {!u.emailVerifiedAt && (
                          <ActionForm action={markGlobalEmailVerified}>
                            <input type="hidden" name="userId" value={u.id} />
                            <ConfirmButton variant="secondary" className="px-2.5 py-1 text-xs" message={`Mark ${u.email} as verified?`}>
                              Mark verified
                            </ConfirmButton>
                          </ActionForm>
                        )}
                        {u.totpEnabledAt && (
                          <ActionForm action={resetGlobalUserTwoStep}>
                            <input type="hidden" name="userId" value={u.id} />
                            <ConfirmButton variant="secondary" className="px-2.5 py-1 text-xs text-amber-800" message={`Reset two-step login for ${u.name}?`}>
                              Reset 2FA
                            </ConfirmButton>
                          </ActionForm>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
