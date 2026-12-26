// =============================================================
// GROUP PERMISSIONS
// Who may see or change a research group. Every group page and
// every group server action calls these ON THE SERVER, because a
// hidden button doesn't stop someone calling an action directly.
//
//   canManageGroup(user, group)  → admin, or the group's supervisor
//   canViewGroup(user, groupId)  → admin, supervisor, or a member
// =============================================================

import "server-only";
import { and, desc, eq, gt, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import {
  groupInvites,
  groupMembers,
  researchGroups,
  tenantInvites,
  tenantMemberships,
  tenants,
  users,
} from "@/db/schema";
import { toTenantScope, type TenantContext, type TenantScope } from "./tenant-core";

// =============================================================
// MULTI-TENANT GROUP HELPERS
// Every check verifies group.tenantId === scope.tenantId,
// even when scope.role === "admin".
// =============================================================

export function canManageTenantGroup(
  ctx: TenantContext | TenantScope,
  group: { tenantId: string | null; supervisorId: string },
) {
  const scope = toTenantScope(ctx);
  if (!group.tenantId || group.tenantId !== scope.tenantId) return false;
  return scope.role === "admin" || group.supervisorId === scope.userId;
}

export async function canViewTenantGroup(ctx: TenantContext | TenantScope, groupId: string) {
  const scope = toTenantScope(ctx);
  const [row] = await db
    .select({ supervisorId: researchGroups.supervisorId, memberId: groupMembers.userId })
    .from(researchGroups)
    .leftJoin(groupMembers, and(eq(groupMembers.groupId, researchGroups.id), eq(groupMembers.userId, scope.userId)))
    .where(and(eq(researchGroups.id, groupId), eq(researchGroups.tenantId, scope.tenantId)));
  if (!row) return false;
  return scope.role === "admin" || row.supervisorId === scope.userId || row.memberId === scope.userId;
}

export async function getTenantGroup(tenantId: string, groupId: string) {
  const [group] = await db
    .select()
    .from(researchGroups)
    .where(and(eq(researchGroups.id, groupId), eq(researchGroups.tenantId, tenantId)));
  return group;
}

export async function getTenantPendingGroupInvites(tenantId: string, email: string) {
  return db
    .select({
      id: groupInvites.id,
      email: groupInvites.email,
      status: groupInvites.status,
      createdAt: groupInvites.createdAt,
      group: { id: researchGroups.id, name: researchGroups.name },
      invitedBy: { name: users.name },
    })
    .from(groupInvites)
    .innerJoin(researchGroups, eq(groupInvites.groupId, researchGroups.id))
    .innerJoin(users, eq(groupInvites.invitedById, users.id))
    .where(
      and(
        eq(groupInvites.tenantId, tenantId),
        eq(researchGroups.tenantId, tenantId),
        eq(groupInvites.email, email.trim().toLowerCase()),
        eq(groupInvites.status, "pending"),
      ),
    )
    .orderBy(desc(groupInvites.createdAt));
}

export async function getAllPendingInvitesForEmail(email: string) {
  const normalized = email.trim().toLowerCase();
  const now = new Date();
  const [pendingTenantInvites, pendingGroupInvites] = await Promise.all([
    db
      .select({
        id: tenantInvites.id,
        role: tenantInvites.role,
        createdAt: tenantInvites.createdAt,
        expiresAt: tenantInvites.expiresAt,
        tenant: { id: tenants.id, slug: tenants.slug, name: tenants.name },
        invitedBy: { name: users.name },
      })
      .from(tenantInvites)
      .innerJoin(tenants, eq(tenantInvites.tenantId, tenants.id))
      .innerJoin(users, eq(tenantInvites.invitedById, users.id))
      .where(
        and(
          eq(tenantInvites.email, normalized),
          eq(tenantInvites.status, "pending"),
          eq(tenants.status, "active"),
          or(isNull(tenantInvites.expiresAt), gt(tenantInvites.expiresAt, now)),
        ),
      )
      .orderBy(desc(tenantInvites.createdAt)),
    db
      .select({
        id: groupInvites.id,
        createdAt: groupInvites.createdAt,
        group: { id: researchGroups.id, name: researchGroups.name },
        tenant: { id: tenants.id, slug: tenants.slug, name: tenants.name },
        invitedBy: { name: users.name },
      })
      .from(groupInvites)
      .innerJoin(researchGroups, eq(groupInvites.groupId, researchGroups.id))
      .innerJoin(tenants, eq(researchGroups.tenantId, tenants.id))
      .innerJoin(users, eq(groupInvites.invitedById, users.id))
      .where(
        and(
          eq(groupInvites.email, normalized),
          eq(groupInvites.status, "pending"),
          eq(tenants.status, "active"),
        ),
      )
      .orderBy(desc(groupInvites.createdAt)),
  ]);
  return { tenantInvites: pendingTenantInvites, groupInvites: pendingGroupInvites };
}

export async function isValidTenantSupervisor(tenantId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ userId: tenantMemberships.userId })
    .from(tenantMemberships)
    .innerJoin(users, eq(tenantMemberships.userId, users.id))
    .where(
      and(
        eq(tenantMemberships.tenantId, tenantId),
        eq(tenantMemberships.userId, userId),
        eq(tenantMemberships.role, "supervisor"),
        eq(tenantMemberships.disabled, false),
        eq(users.disabled, false),
      ),
    );
  return !!row;
}
