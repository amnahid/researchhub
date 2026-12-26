// TENANT ADMIN → MEMBERS actions.
// STRICT BOUNDARY: tenant admins only manage membership, roles, and
// per-tenant disabling inside THEIR workspace. They cannot reset global
// passwords, strip global 2FA, force-verify emails, or ban users globally.
"use server";

import { revalidatePath } from "next/cache";
import { and, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  groupMembers,
  projects,
  researchGroups,
  tenantInvites,
  tenantMemberships,
  users,
  USER_ROLES,
} from "@/db/schema";
import { sendTenantInviteEmail } from "@/lib/account-emails";
import type { FormState } from "@/lib/form-state";
import { removeFromProjects } from "@/lib/projects";
import { rateLimit } from "@/lib/rate-limit";
import { logSecurityEvent } from "@/lib/security-log";
import { countActiveTenantAdmins, requireTenantRole } from "@/lib/tenant";

const UserIdSchema = z.string().min(1).max(100);
const InviteSchema = z.object({
  email: z.email("Enter a valid email address").max(254).trim().toLowerCase(),
  role: z.enum(USER_ROLES, "Choose a role"),
});

async function loadTenantMemberTarget(formData: FormData) {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantRole(slug, "admin");
  const userId = UserIdSchema.safeParse(formData.get("userId"));
  if (!userId.success || userId.data === ctx.user.id) return null;

  const [target] = await db
    .select({
      userId: tenantMemberships.userId,
      role: tenantMemberships.role,
      disabled: tenantMemberships.disabled,
      email: users.email,
      name: users.name,
    })
    .from(tenantMemberships)
    .innerJoin(users, eq(tenantMemberships.userId, users.id))
    .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, userId.data)));
  return target ? { ctx, target } : null;
}

export async function inviteTenantMember(_prev: FormState, formData: FormData): Promise<FormState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantRole(slug, "admin");

  const values = {
    email: String(formData.get("email") ?? ""),
    role: String(formData.get("role") ?? "researcher"),
  };
  const parsed = InviteSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const { email, role } = parsed.data;

  const limit = await rateLimit("invite", `${ctx.tenant.id}:${ctx.user.id}`, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message, values };

  const [existingUser] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (existingUser) {
    const [member] = await db
      .select({ userId: tenantMemberships.userId, disabled: tenantMemberships.disabled })
      .from(tenantMemberships)
      .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, existingUser.id)));
    if (member) {
      return {
        errors: {
          email: [
            member.disabled
              ? "This person is already in the workspace (currently disabled — re-enable them below)"
              : "This person is already a member of this workspace",
          ],
        },
        values,
      };
    }
  }

  const [pending] = await db
    .select({ id: tenantInvites.id })
    .from(tenantInvites)
    .where(
      and(
        eq(tenantInvites.tenantId, ctx.tenant.id),
        eq(tenantInvites.email, email),
        eq(tenantInvites.status, "pending"),
      ),
    );
  if (pending) return { errors: { email: ["This email already has a pending invitation"] }, values };

  const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  await db.insert(tenantInvites).values({
    tenantId: ctx.tenant.id,
    email,
    role,
    invitedById: ctx.user.id,
    expiresAt,
  });

  sendTenantInviteEmail({
    to: email,
    tenantName: ctx.tenant.name,
    tenantSlug: ctx.tenant.slug,
    inviterName: ctx.user.name,
    role,
  });

  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: "member_invited",
    userId: ctx.user.id,
    email,
    detail: `Invited ${email} as ${role}`,
  });

  revalidatePath(`${ctx.basePath}/admin/users`);
  return { success: `Invitation sent to ${email}` };
}

export async function cancelTenantInvite(formData: FormData) {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantRole(slug, "admin");
  const inviteId = z.string().min(1).max(100).safeParse(formData.get("inviteId"));
  if (!inviteId.success) return;

  await db
    .delete(tenantInvites)
    .where(
      and(
        eq(tenantInvites.id, inviteId.data),
        eq(tenantInvites.tenantId, ctx.tenant.id),
        eq(tenantInvites.status, "pending"),
      ),
    );
  revalidatePath(`${ctx.basePath}/admin/users`);
}

export async function updateMemberRole(formData: FormData) {
  const loaded = await loadTenantMemberTarget(formData);
  const role = z.enum(USER_ROLES).safeParse(formData.get("role"));
  if (!loaded || !role.success) return { message: "That role change isn't allowed." };
  const { ctx, target } = loaded;
  if (target.role === role.data) return { success: "Role unchanged" };

  if (target.role === "admin" && !target.disabled && (await countActiveTenantAdmins(ctx.tenant.id)) <= 1) {
    return { message: "Cannot demote the last active admin of this workspace." };
  }

  await db
    .update(tenantMemberships)
    .set({ role: role.data })
    .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, target.userId)));

  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: "role_changed",
    userId: ctx.user.id,
    email: target.email,
    detail: `Role in ${ctx.tenant.slug} changed from ${target.role} to ${role.data}`,
  });
  revalidatePath(`${ctx.basePath}/admin/users`);
}

export async function setMemberDisabled(formData: FormData) {
  const loaded = await loadTenantMemberTarget(formData);
  if (!loaded) return { message: "That member can't be changed." };
  const { ctx, target } = loaded;
  const disable = formData.get("disabled") === "true";
  if (target.disabled === disable) return { success: disable ? "Already disabled" : "Already enabled" };

  if (disable && target.role === "admin" && (await countActiveTenantAdmins(ctx.tenant.id)) <= 1) {
    return { message: "Cannot disable the last active admin of this workspace." };
  }

  await db
    .update(tenantMemberships)
    .set({
      disabled: disable,
      // Disabling revokes this tenant's private .ics calendar feed immediately
      ...(disable && { calendarTokenHash: null }),
    })
    .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, target.userId)));

  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: disable ? "member_disabled" : "member_enabled",
    userId: ctx.user.id,
    email: target.email,
    detail: disable ? `Disabled in ${ctx.tenant.slug}` : `Re-enabled in ${ctx.tenant.slug}`,
  });
  revalidatePath(`${ctx.basePath}/admin/users`);
}

export async function removeTenantMember(formData: FormData) {
  const loaded = await loadTenantMemberTarget(formData);
  if (!loaded) return { message: "That member can't be removed." };
  const { ctx, target } = loaded;

  if (target.role === "admin" && !target.disabled && (await countActiveTenantAdmins(ctx.tenant.id)) <= 1) {
    return { message: "Cannot remove the last active admin of this workspace." };
  }

  const [supervised] = await db
    .select({ n: count() })
    .from(researchGroups)
    .where(and(eq(researchGroups.tenantId, ctx.tenant.id), eq(researchGroups.supervisorId, target.userId)));
  if (supervised.n > 0) {
    return { message: "Reassign the research groups this member supervises before removing them." };
  }

  await db.transaction(async (tx) => {
    const tenantGroups = await tx
      .select({ id: researchGroups.id })
      .from(researchGroups)
      .where(eq(researchGroups.tenantId, ctx.tenant.id));
    const groupIds = tenantGroups.map((g) => g.id);

    if (groupIds.length > 0) {
      await tx
        .delete(groupMembers)
        .where(and(eq(groupMembers.userId, target.userId), inArray(groupMembers.groupId, groupIds)));
      const tenantProjects = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.tenantId, ctx.tenant.id));
      await removeFromProjects(
        tx,
        target.userId,
        tenantProjects.map((p) => p.id),
      );
    }

    await tx
      .delete(tenantMemberships)
      .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, target.userId)));
  });

  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: "member_removed",
    userId: ctx.user.id,
    email: target.email,
    detail: `Removed from ${ctx.tenant.slug}`,
  });
  revalidatePath(`${ctx.basePath}/admin/users`);
  return { success: `${target.name} removed from this workspace` };
}
