// =============================================================
// GROUP DETAIL ACTIONS — tenant-scoped.
// Invite / cancel invite / remove member / edit / delete.
// Every action re-checks tenant membership and permissions on the server.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  groupInvites,
  groupMembers,
  literatureReviews,
  projects,
  researchGroups,
  submissions,
  tenantMemberships,
  users,
} from "@/db/schema";
import { requireTenantAccess, requireTenantRole } from "@/lib/tenant";
import { getTenantMembership } from "@/lib/tenant-core";
import { canManageTenantGroup, getTenantGroup, isValidTenantSupervisor } from "@/lib/groups";
import { removeFromProjects } from "@/lib/projects";
import { logActivity } from "@/lib/activity";
import { notify } from "@/lib/notify";
import type { FormState } from "@/lib/form-state";
import { rateLimit } from "@/lib/rate-limit";
import { denyAccess } from "@/lib/security-log";

// Load the group named in the form inside the user's active tenant and
// verify the user may manage it. Unknown group → 404. Not allowed → /forbidden.
async function loadManagedGroup(formData: FormData) {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantAccess(slug);
  const groupId = String(formData.get("groupId") ?? "");
  const group = await getTenantGroup(ctx.tenant.id, groupId);
  if (!group) notFound();
  if (!canManageTenantGroup(ctx, group)) return denyAccess(ctx.user, "manage group", ctx.tenant.id);
  return { ctx, group };
}

// Refresh every page in this tenant that shows group data
function refreshGroupPages(basePath: string, groupId: string) {
  revalidatePath(`${basePath}/groups`);
  revalidatePath(`${basePath}/groups/${groupId}`);
  revalidatePath(`${basePath}/dashboard`);
}

// ---------------- INVITE A MEMBER ----------------

const InviteSchema = z.object({
  email: z.email("Enter a valid email address").max(254).trim().toLowerCase(),
});

export async function inviteMember(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, group } = await loadManagedGroup(formData);

  const values = { email: String(formData.get("email") ?? "") };
  const parsed = InviteSchema.safeParse(values);
  if (!parsed.success) {
    return { errors: z.flattenError(parsed.error).fieldErrors, values };
  }
  const { email } = parsed.data;

  // At most 30 invites per hour per user
  const limit = await rateLimit("invite", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message, values };

  // Does this person already have an account? Are they already in the group or disabled in this tenant?
  const [invitee] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  const existingMembership = invitee ? await getTenantMembership(ctx.tenant.id, invitee.id) : null;
  if (invitee) {
    if (existingMembership?.disabled) {
      return { errors: { email: ["This person's access to this workspace is disabled."] }, values };
    }
    const [member] = await db
      .select({ userId: groupMembers.userId })
      .from(groupMembers)
      .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, invitee.id)));
    if (member) return { errors: { email: ["This person is already a member"] }, values };
  }

  const [existingInvite] = await db
    .select({ id: groupInvites.id })
    .from(groupInvites)
    .where(
      and(
        eq(groupInvites.tenantId, ctx.tenant.id),
        eq(groupInvites.groupId, group.id),
        eq(groupInvites.email, email),
        eq(groupInvites.status, "pending"),
      ),
    );
  if (existingInvite) return { errors: { email: ["This email already has a pending invite"] }, values };

  await db.transaction(async (tx) => {
    await tx.insert(groupInvites).values({
      tenantId: ctx.tenant.id,
      groupId: group.id,
      email,
      invitedById: ctx.user.id,
    });
    // Notify existing accounts in-tenant if already a member, or globally if not yet joined
    if (invitee) {
      await notify(
        {
          tenantId: existingMembership ? ctx.tenant.id : null,
          tenantName: ctx.tenant.name,
          userIds: [invitee.id],
          message: `You've been invited to join ${group.name} (${ctx.tenant.name})`,
          link: existingMembership ? `${ctx.basePath}/groups` : "/workspaces",
          actorId: ctx.user.id,
        },
        tx,
      );
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `invited ${email} to ${group.name}`,
        entityType: "group",
        entityId: group.id,
        groupId: group.id,
      },
      tx,
    );
  });

  refreshGroupPages(ctx.basePath, group.id);
  return {
    success: invitee
      ? `Invitation sent to ${email}`
      : `Invitation saved for ${email}. No account uses this email yet: they'll see it after registering.`,
  };
}

// ---------------- CANCEL AN INVITE ----------------

const InviteIdSchema = z.object({ inviteId: z.string().min(1).max(100) });

export async function cancelInvite(formData: FormData) {
  const { ctx, group } = await loadManagedGroup(formData);
  const parsed = InviteIdSchema.safeParse({ inviteId: formData.get("inviteId") });
  if (!parsed.success) return;

  await db
    .delete(groupInvites)
    .where(
      and(
        eq(groupInvites.id, parsed.data.inviteId),
        eq(groupInvites.tenantId, ctx.tenant.id),
        eq(groupInvites.groupId, group.id),
        eq(groupInvites.status, "pending"),
      ),
    );

  refreshGroupPages(ctx.basePath, group.id);
}

// ---------------- ADD AN EXISTING WORKSPACE MEMBER ----------------

const MemberSchema = z.object({ userId: z.string().min(1).max(100) });

export async function addGroupMember(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, group } = await loadManagedGroup(formData);
  const parsed = MemberSchema.safeParse({ userId: formData.get("userId") });
  if (!parsed.success) return { errors: { userId: ["Choose a workspace member"] } };
  const { userId } = parsed.data;

  const [candidate] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(tenantMemberships)
    .innerJoin(users, eq(tenantMemberships.userId, users.id))
    .where(
      and(
        eq(tenantMemberships.tenantId, ctx.tenant.id),
        eq(tenantMemberships.userId, userId),
        eq(tenantMemberships.disabled, false),
        eq(users.disabled, false),
      ),
    );
  if (!candidate) return { errors: { userId: ["Choose an active member of this workspace"] } };

  const [existing] = await db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, userId)));
  if (existing) return { errors: { userId: ["This person is already in the group"] } };

  await db.transaction(async (tx) => {
    await tx.insert(groupMembers).values({ groupId: group.id, userId, role: "member" });
    await tx
      .delete(groupInvites)
      .where(
        and(
          eq(groupInvites.tenantId, ctx.tenant.id),
          eq(groupInvites.groupId, group.id),
          eq(groupInvites.email, candidate.email.toLowerCase()),
          eq(groupInvites.status, "pending"),
        ),
      );
    await notify(
      {
        tenantId: ctx.tenant.id,
        tenantName: ctx.tenant.name,
        userIds: [candidate.id],
        message: `${ctx.user.name} added you to ${group.name}`,
        link: `${ctx.basePath}/groups/${group.id}`,
        actorId: ctx.user.id,
      },
      tx,
    );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `added ${candidate.name} to ${group.name}`,
        entityType: "group",
        entityId: group.id,
        groupId: group.id,
      },
      tx,
    );
  });

  refreshGroupPages(ctx.basePath, group.id);
  return { success: `Added ${candidate.name} to ${group.name}` };
}

// ---------------- UPDATE GROUP MEMBER ROLE ----------------

const RoleSchema = z.object({
  userId: z.string().min(1).max(100),
  role: z.enum(["lead", "member"]),
});

export async function updateGroupMemberRole(formData: FormData): Promise<FormState> {
  const { ctx, group } = await loadManagedGroup(formData);
  const parsed = RoleSchema.safeParse({
    userId: formData.get("userId"),
    role: formData.get("role"),
  });
  if (!parsed.success) return { message: "Invalid member role." };
  const { userId, role } = parsed.data;
  if (userId === group.supervisorId) {
    return { message: "Change the group supervisor in Edit group instead." };
  }

  const [member] = await db
    .select({ name: users.name, role: groupMembers.role })
    .from(groupMembers)
    .innerJoin(users, eq(groupMembers.userId, users.id))
    .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, userId)));
  if (!member) return { message: "Member not found." };
  if (member.role === role) return { success: "Role unchanged" };

  await db.transaction(async (tx) => {
    await tx
      .update(groupMembers)
      .set({ role })
      .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, userId)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `set ${member.name}'s role to ${role} in ${group.name}`,
        entityType: "group",
        entityId: group.id,
        groupId: group.id,
      },
      tx,
    );
  });

  refreshGroupPages(ctx.basePath, group.id);
  return { success: `${member.name} is now a group ${role === "lead" ? "co-lead" : "member"}` };
}

// ---------------- LEAVE GROUP (SELF) ----------------

export async function leaveGroup(formData: FormData): Promise<FormState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantAccess(slug);
  const groupId = String(formData.get("groupId") ?? "");
  const group = await getTenantGroup(ctx.tenant.id, groupId);
  if (!group) notFound();
  if (ctx.user.id === group.supervisorId) {
    return { message: "The group supervisor can't leave the group." };
  }

  const [member] = await db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, ctx.user.id)));
  if (!member) return { message: "You aren't a member of this group." };

  await db.transaction(async (tx) => {
    await tx
      .delete(groupMembers)
      .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, ctx.user.id)));
    const groupProjects = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.tenantId, ctx.tenant.id), eq(projects.groupId, group.id)));
    await removeFromProjects(
      tx,
      ctx.user.id,
      groupProjects.map((p) => p.id),
    );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `left group ${group.name}`,
        entityType: "group",
        entityId: group.id,
        groupId: group.id,
      },
      tx,
    );
  });

  refreshGroupPages(ctx.basePath, group.id);
  revalidatePath(`${ctx.basePath}/projects`, "layout");
  revalidatePath(`${ctx.basePath}/tasks`, "layout");
  redirect(`${ctx.basePath}/groups`);
}

// ---------------- REMOVE A MEMBER ----------------

export async function removeMember(formData: FormData) {
  const { ctx, group } = await loadManagedGroup(formData);
  const parsed = MemberSchema.safeParse({ userId: formData.get("userId") });
  if (!parsed.success) return;
  const { userId } = parsed.data;

  // The supervisor can't be removed; an admin changes the supervisor instead
  if (userId === group.supervisorId) return;

  const [member] = await db
    .select({ role: groupMembers.role, name: users.name })
    .from(groupMembers)
    .innerJoin(users, eq(groupMembers.userId, users.id))
    .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, userId)));
  if (!member) return;

  await db.transaction(async (tx) => {
    await tx.delete(groupMembers).where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, userId)));
    // Leaving the group also means leaving all of its projects
    const groupProjects = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.tenantId, ctx.tenant.id), eq(projects.groupId, group.id)));
    await removeFromProjects(
      tx,
      userId,
      groupProjects.map((p) => p.id),
    );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `removed ${member.name} from ${group.name}`,
        entityType: "group",
        entityId: group.id,
        groupId: group.id,
      },
      tx,
    );
  });

  refreshGroupPages(ctx.basePath, group.id);
  revalidatePath(`${ctx.basePath}/projects`, "layout");
  revalidatePath(`${ctx.basePath}/tasks`, "layout");
}

// ---------------- EDIT GROUP ----------------

const EditSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  description: z.string().trim().max(1000, "Keep the description under 1000 characters"),
  supervisorId: z.string().max(100).optional(),
});

export async function updateGroup(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, group } = await loadManagedGroup(formData);

  const values = {
    name: String(formData.get("name") ?? ""),
    description: String(formData.get("description") ?? ""),
    supervisorId: String(formData.get("supervisorId") ?? ""),
  };
  const parsed = EditSchema.safeParse(values);
  if (!parsed.success) {
    return { errors: z.flattenError(parsed.error).fieldErrors, values };
  }
  const { name, description } = parsed.data;

  // Only tenant admins may change the supervisor.
  const newSupervisorId =
    ctx.membership.role === "admin" && parsed.data.supervisorId && parsed.data.supervisorId !== group.supervisorId
      ? parsed.data.supervisorId
      : null;

  if (newSupervisorId) {
    if (!(await isValidTenantSupervisor(ctx.tenant.id, newSupervisorId))) {
      return { errors: { supervisorId: ["Choose an active supervisor in this workspace"] }, values };
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .update(researchGroups)
      .set({ name, description: description || null, ...(newSupervisorId && { supervisorId: newSupervisorId }) })
      .where(and(eq(researchGroups.id, group.id), eq(researchGroups.tenantId, ctx.tenant.id)));

    if (newSupervisorId) {
      await tx
        .update(groupMembers)
        .set({ role: "member" })
        .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, group.supervisorId)));
      await tx
        .insert(groupMembers)
        .values({ groupId: group.id, userId: newSupervisorId, role: "lead" })
        .onConflictDoUpdate({ target: [groupMembers.groupId, groupMembers.userId], set: { role: "lead" } });
    }

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: newSupervisorId ? `edited group ${name} and changed its supervisor` : `edited group ${name}`,
        entityType: "group",
        entityId: group.id,
        groupId: group.id,
      },
      tx,
    );
  });

  refreshGroupPages(ctx.basePath, group.id);
  return { success: "Group updated" };
}

// ---------------- DELETE GROUP (tenant admins only) ----------------

export async function deleteGroup(formData: FormData) {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantRole(slug, "admin");
  const group = await getTenantGroup(ctx.tenant.id, String(formData.get("groupId") ?? ""));
  if (!group) notFound();

  const [[p], [s], [r]] = await Promise.all([
    db
      .select({ n: count() })
      .from(projects)
      .where(and(eq(projects.tenantId, ctx.tenant.id), eq(projects.groupId, group.id))),
    db
      .select({ n: count() })
      .from(submissions)
      .where(and(eq(submissions.tenantId, ctx.tenant.id), eq(submissions.groupId, group.id))),
    db
      .select({ n: count() })
      .from(literatureReviews)
      .where(and(eq(literatureReviews.tenantId, ctx.tenant.id), eq(literatureReviews.groupId, group.id))),
  ]);
  if (p.n > 0 || s.n > 0 || r.n > 0) return;

  await db.transaction(async (tx) => {
    await tx
      .delete(groupInvites)
      .where(and(eq(groupInvites.groupId, group.id), eq(groupInvites.tenantId, ctx.tenant.id)));
    await tx.delete(groupMembers).where(eq(groupMembers.groupId, group.id));
    await tx
      .delete(researchGroups)
      .where(and(eq(researchGroups.id, group.id), eq(researchGroups.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `deleted group ${group.name}`,
        entityType: "group",
        entityId: group.id,
        groupId: group.id,
      },
      tx,
    );
  });

  revalidatePath(`${ctx.basePath}/groups`);
  revalidatePath(`${ctx.basePath}/dashboard`);
  redirect(`${ctx.basePath}/groups`);
}
