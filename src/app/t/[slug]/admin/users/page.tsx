import { and, asc, desc, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { tenantInvites, tenantMemberships, users, USER_ROLES } from "@/db/schema";
import { contains } from "@/lib/search";
import { requireTenantRole } from "@/lib/tenant";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SearchBox } from "@/components/search-box";
import { SubmitButton } from "@/components/submit-button";
import { Card, EmptyState, PageHeader, RoleBadge, formatDate } from "@/components/ui";
import {
  cancelTenantInvite,
  removeTenantMember,
  setMemberDisabled,
  updateMemberRole,
} from "./actions";
import { InviteMemberForm } from "./invite-member-form";

export const metadata = { title: "Members" };

export default async function TenantUsersPage(props: PageProps<"/t/[slug]/admin/users">) {
  const { slug } = await props.params;
  const ctx = await requireTenantRole(slug, "admin");
  const q = textParam((await props.searchParams).q);

  const [members, invites] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: tenantMemberships.role,
        designation: tenantMemberships.designation,
        disabled: tenantMemberships.disabled,
        joinedAt: tenantMemberships.joinedAt,
      })
      .from(tenantMemberships)
      .innerJoin(users, eq(tenantMemberships.userId, users.id))
      .where(
        and(
          eq(tenantMemberships.tenantId, ctx.tenant.id),
          q ? or(contains(users.name, q), contains(users.email, q)) : undefined,
        ),
      )
      .orderBy(asc(users.name)),
    db
      .select({
        id: tenantInvites.id,
        email: tenantInvites.email,
        role: tenantInvites.role,
        createdAt: tenantInvites.createdAt,
        invitedBy: users.name,
      })
      .from(tenantInvites)
      .innerJoin(users, eq(tenantInvites.invitedById, users.id))
      .where(and(eq(tenantInvites.tenantId, ctx.tenant.id), eq(tenantInvites.status, "pending")))
      .orderBy(desc(tenantInvites.createdAt)),
  ]);

  return (
    <>
      <PageHeader
        title="Members"
        description={`People in ${ctx.tenant.name}. Share /join/${ctx.tenant.slug} or invite by email.`}
      />

      <Card className="mb-6">
        <InviteMemberForm tenantSlug={ctx.tenant.slug} />
      </Card>

      {invites.length > 0 && (
        <Card className="mb-6">
          <h2 className="mb-2 font-semibold text-slate-900">Pending invitations ({invites.length})</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {invites.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <div>
                  <span className="font-medium text-slate-900">{inv.email}</span>{" "}
                  <RoleBadge role={inv.role} />
                  <span className="ml-2 text-xs text-slate-500">invited by {inv.invitedBy} · {formatDate(inv.createdAt)}</span>
                </div>
                <ActionForm action={cancelTenantInvite}>
                  <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                  <input type="hidden" name="inviteId" value={inv.id} />
                  <SubmitButton variant="ghost" className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50" pendingText="Cancelling...">
                    Cancel
                  </SubmitButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="mb-4 max-w-sm">
        <SearchBox label="Search members" placeholder="Search by name or email" />
      </div>

      {members.length === 0 ? (
        <EmptyState>No members match &quot;{q}&quot;.</EmptyState>
      ) : (
        <Card className="relative overflow-x-auto" padding="p-0">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Designation</th>
                <th className="px-4 py-3 font-medium">Joined</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Workspace access</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {members.map((u) => (
                <tr key={u.id} aria-label={u.name} className={u.disabled ? "bg-slate-50" : undefined}>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{u.name}</span>
                      {u.disabled && (
                        <span className="inline-flex rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200 ring-inset">
                          Disabled
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">{u.email}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{u.designation ?? "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDate(u.joinedAt)}</td>
                  <td className="px-4 py-3">
                    {u.id === ctx.user.id ? (
                      <span className="flex items-center gap-2">
                        <RoleBadge role={u.role} />
                        <span className="text-xs text-slate-500">(you)</span>
                      </span>
                    ) : (
                      <ActionForm action={updateMemberRole} className="flex items-center gap-2">
                        <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                        <input type="hidden" name="userId" value={u.id} />
                        <select
                          name="role"
                          defaultValue={u.role}
                          aria-label={`Role for ${u.name}`}
                          className="rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs"
                        >
                          {USER_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                        <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs" pendingText="Saving...">
                          Save
                        </SubmitButton>
                      </ActionForm>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {u.id === ctx.user.id ? (
                      <span className="text-xs text-slate-400">—</span>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <ActionForm action={setMemberDisabled}>
                          <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                          <input type="hidden" name="userId" value={u.id} />
                          <input type="hidden" name="disabled" value={u.disabled ? "false" : "true"} />
                          <ConfirmButton
                            variant="secondary"
                            className={`px-2.5 py-1 text-xs ${u.disabled ? "text-emerald-700" : "text-amber-800"}`}
                            message={
                              u.disabled
                                ? `Re-enable ${u.name} in ${ctx.tenant.name}?`
                                : `Disable ${u.name} in ${ctx.tenant.name}? Their access and calendar feed for this workspace stop immediately.`
                            }
                          >
                            {u.disabled ? "Enable" : "Disable"}
                          </ConfirmButton>
                        </ActionForm>
                        <ActionForm action={removeTenantMember}>
                          <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                          <input type="hidden" name="userId" value={u.id} />
                          <ConfirmButton
                            variant="secondary"
                            className="px-2.5 py-1 text-xs text-rose-700"
                            message={`Remove ${u.name} from ${ctx.tenant.name}? They'll leave all groups and projects here.`}
                          >
                            Remove
                          </ConfirmButton>
                        </ActionForm>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <p className="mt-4 text-xs text-slate-500">
        Global account actions (password resets, 2FA resets, and platform bans) are managed by platform super-admins so shared accounts stay protected across workspaces.
      </p>
    </>
  );
}
