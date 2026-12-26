// =============================================================
// PROJECT PERMISSIONS
// Every project/task page and server action asks these functions,
// on the server, whether the user may see or change something.
//
//   canViewProject   → admin, the group's supervisor, or any group member
//   canManageProject → admin, or the group's supervisor
//   isProjectMember  → has a row in project_members
// =============================================================

import "server-only";
import { and, eq, inArray, ne, or } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { groupMembers, projectMembers, projects, researchGroups, tasks, tenantMemberships, users } from "@/db/schema";
import { toTenantScope, type TenantContext, type TenantScope } from "./tenant-core";

export async function isProjectMember(userId: string, projectId: string) {
  const [m] = await db
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));
  return !!m;
}

// Take someone off one or more projects. Their tasks that aren't Done
// become unassigned, so nobody is left "owning" work they can't see.
// Done tasks keep their name, as a record of who did the work.
export async function removeFromProjects(tx: Tx, userId: string, projectIds: string[]) {
  if (projectIds.length === 0) return;
  await tx
    .delete(projectMembers)
    .where(and(eq(projectMembers.userId, userId), inArray(projectMembers.projectId, projectIds)));
  await tx
    .update(tasks)
    .set({ assigneeId: null })
    .where(and(eq(tasks.assigneeId, userId), inArray(tasks.projectId, projectIds), ne(tasks.status, "done")));
}

// =============================================================
// MULTI-TENANT PROJECT HELPERS
// viewableTenantGroupIds ALWAYS returns string[] (never null),
// so a tenant admin can never accidentally query across tenants.
// =============================================================

export async function viewableTenantGroupIds(ctx: TenantContext | TenantScope): Promise<string[]> {
  const scope = toTenantScope(ctx);
  if (scope.role === "admin") {
    const rows = await db
      .select({ id: researchGroups.id })
      .from(researchGroups)
      .where(eq(researchGroups.tenantId, scope.tenantId));
    return rows.map((r) => r.id);
  }
  const memberOf = db
    .select({ id: groupMembers.groupId })
    .from(groupMembers)
    .where(eq(groupMembers.userId, scope.userId));
  const rows = await db
    .select({ id: researchGroups.id })
    .from(researchGroups)
    .where(
      and(
        eq(researchGroups.tenantId, scope.tenantId),
        or(eq(researchGroups.supervisorId, scope.userId), inArray(researchGroups.id, memberOf)),
      ),
    );
  return rows.map((r) => r.id);
}

export async function managedTenantGroups(ctx: TenantContext | TenantScope) {
  const scope = toTenantScope(ctx);
  return db
    .select({ id: researchGroups.id, name: researchGroups.name, supervisorId: researchGroups.supervisorId })
    .from(researchGroups)
    .where(
      scope.role === "admin"
        ? eq(researchGroups.tenantId, scope.tenantId)
        : and(eq(researchGroups.tenantId, scope.tenantId), eq(researchGroups.supervisorId, scope.userId)),
    )
    .orderBy(researchGroups.name);
}

export async function getTenantProjectAccess(ctx: TenantContext | TenantScope, projectId: string) {
  const scope = toTenantScope(ctx);
  const [row] = await db
    .select({ project: projects, supervisorId: researchGroups.supervisorId })
    .from(projects)
    .innerJoin(researchGroups, eq(projects.groupId, researchGroups.id))
    .where(
      and(
        eq(projects.id, projectId),
        eq(projects.tenantId, scope.tenantId),
        eq(researchGroups.tenantId, scope.tenantId),
      ),
    );
  if (!row) return undefined;
  const { project } = row;
  const canManage = scope.role === "admin" || row.supervisorId === scope.userId;
  const [[groupMember], [projectMember]] = await Promise.all([
    canManage
      ? Promise.resolve([{ userId: scope.userId }])
      : db
          .select({ userId: groupMembers.userId })
          .from(groupMembers)
          .where(and(eq(groupMembers.groupId, project.groupId), eq(groupMembers.userId, scope.userId))),
    db
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, project.id), eq(projectMembers.userId, scope.userId))),
  ]);
  return {
    project,
    supervisorId: row.supervisorId,
    canView: canManage || !!groupMember,
    canManage,
    isMember: !!projectMember,
  };
}

export async function canManageTenantProject(
  ctx: TenantContext | TenantScope,
  project: { id: string; groupId: string; tenantId?: string | null },
) {
  const scope = toTenantScope(ctx);
  if (project.tenantId !== undefined && project.tenantId !== scope.tenantId) return false;
  const [g] = await db
    .select({ supervisorId: researchGroups.supervisorId })
    .from(researchGroups)
    .where(and(eq(researchGroups.id, project.groupId), eq(researchGroups.tenantId, scope.tenantId)));
  if (!g) return false;
  return scope.role === "admin" || g.supervisorId === scope.userId;
}

export async function canViewTenantProject(
  ctx: TenantContext | TenantScope,
  project: { id: string; groupId: string; tenantId?: string | null },
) {
  const scope = toTenantScope(ctx);
  if (project.tenantId !== undefined && project.tenantId !== scope.tenantId) return false;
  const [row] = await db
    .select({ supervisorId: researchGroups.supervisorId, memberId: groupMembers.userId })
    .from(researchGroups)
    .leftJoin(groupMembers, and(eq(groupMembers.groupId, researchGroups.id), eq(groupMembers.userId, scope.userId)))
    .where(and(eq(researchGroups.id, project.groupId), eq(researchGroups.tenantId, scope.tenantId)));
  if (!row) return false;
  return scope.role === "admin" || row.supervisorId === scope.userId || row.memberId === scope.userId;
}

// Verify a user is an active tenant member AND belongs to (or supervises) the group
export async function validateTenantGroupMember(
  tenantId: string,
  groupId: string,
  userId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ supervisorId: researchGroups.supervisorId, memberId: groupMembers.userId })
    .from(researchGroups)
    .innerJoin(
      tenantMemberships,
      and(eq(tenantMemberships.tenantId, tenantId), eq(tenantMemberships.userId, userId), eq(tenantMemberships.disabled, false)),
    )
    .innerJoin(users, and(eq(users.id, userId), eq(users.disabled, false)))
    .leftJoin(groupMembers, and(eq(groupMembers.groupId, researchGroups.id), eq(groupMembers.userId, userId)))
    .where(and(eq(researchGroups.id, groupId), eq(researchGroups.tenantId, tenantId)));
  if (!row) return false;
  return row.supervisorId === userId || row.memberId === userId;
}
