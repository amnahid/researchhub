// =============================================================
// LIBRARY PERMISSIONS (tenant-scoped)
// =============================================================

import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { libraryReferences } from "@/db/schema";
import { canManageTenantGroup, canViewTenantGroup, getTenantGroup } from "./groups";
import { toTenantScope, type TenantContext, type TenantScope } from "./tenant-core";

export async function getTenantLibraryAccess(ctx: TenantContext | TenantScope, groupId: string) {
  const scope = toTenantScope(ctx);
  const group = await getTenantGroup(scope.tenantId, groupId.slice(0, 100));
  if (!group) return null;
  const canView = await canViewTenantGroup(scope, group.id);
  return {
    group,
    canView,
    canAdd: canView,
    canManage: canView && canManageTenantGroup(scope, group),
  };
}

export async function getTenantReferenceAccess(ctx: TenantContext | TenantScope, referenceId: string) {
  const scope = toTenantScope(ctx);
  const [ref] = await db
    .select()
    .from(libraryReferences)
    .where(and(eq(libraryReferences.id, referenceId.slice(0, 100)), eq(libraryReferences.tenantId, scope.tenantId)));
  if (!ref) return null;
  const access = await getTenantLibraryAccess(scope, ref.groupId);
  if (!access?.canView) return null;
  return { ref, ...access, canEdit: access.canManage || ref.addedById === scope.userId };
}
