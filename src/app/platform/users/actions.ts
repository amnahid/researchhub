"use server";

import { revalidatePath } from "next/cache";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { recoveryCodes, users } from "@/db/schema";
import { sendNoticeLater } from "@/lib/account-emails";
import { requireSuperAdmin } from "@/lib/auth";
import { notify } from "@/lib/notify";
import { generateTempPassword, hashPassword } from "@/lib/passwords";
import { logSecurityEvent } from "@/lib/security-log";

const UserIdSchema = z.string().min(1).max(100);

async function loadTarget(formData: FormData) {
  const admin = await requireSuperAdmin();
  const userId = UserIdSchema.safeParse(formData.get("userId"));
  if (!userId.success || userId.data === admin.id) return null;
  const [target] = await db
    .select({ id: users.id, email: users.email, disabled: users.disabled, isSuperAdmin: users.isSuperAdmin })
    .from(users)
    .where(eq(users.id, userId.data));
  return target ? { admin, target } : null;
}

export async function setGlobalUserDisabled(formData: FormData) {
  const loaded = await loadTarget(formData);
  if (!loaded) return { message: "That account can't be changed." };
  const { admin, target } = loaded;
  const disable = formData.get("disabled") === "true";
  if (target.disabled === disable) return { success: disable ? "Already disabled" : "Already enabled" };

  if (disable && target.isSuperAdmin) {
    const [active] = await db
      .select({ n: count() })
      .from(users)
      .where(and(eq(users.isSuperAdmin, true), eq(users.disabled, false)));
    if (active.n <= 1) return { message: "Cannot disable the last active super-admin." };
  }

  await db
    .update(users)
    .set({ disabled: disable, ...(disable && { sessionVersion: sql`${users.sessionVersion} + 1` }) })
    .where(eq(users.id, target.id));
  await logSecurityEvent({
    type: disable ? "user_disabled" : "user_enabled",
    userId: admin.id,
    email: target.email,
    detail: disable ? "Global account disabled by super-admin" : "Global account enabled by super-admin",
  });
  revalidatePath("/platform/users");
}

export type ResetState = { tempPassword?: string; email?: string; error?: string } | undefined;

export async function resetGlobalUserPassword(_prev: ResetState, formData: FormData): Promise<ResetState> {
  const loaded = await loadTarget(formData);
  if (!loaded) return { error: "That user can't be reset." };
  const { admin, target } = loaded;

  const tempPassword = generateTempPassword();
  await db
    .update(users)
    .set({
      passwordHash: await hashPassword(tempPassword),
      mustChangePassword: true,
      sessionVersion: sql`${users.sessionVersion} + 1`,
    })
    .where(eq(users.id, target.id));
  await logSecurityEvent({
    type: "password_reset",
    userId: admin.id,
    email: target.email,
    detail: "Super-admin reset the global password",
  });
  revalidatePath("/platform/users");
  return { tempPassword, email: target.email };
}

export async function markGlobalEmailVerified(formData: FormData) {
  const loaded = await loadTarget(formData);
  if (!loaded) return { message: "That account can't be changed." };
  const { admin, target } = loaded;
  const done = await db
    .update(users)
    .set({ emailVerifiedAt: new Date() })
    .where(and(eq(users.id, target.id), isNull(users.emailVerifiedAt)))
    .returning({ id: users.id });
  if (!done.length) return { success: "Already verified" };
  await logSecurityEvent({
    type: "email_verified",
    userId: admin.id,
    email: target.email,
    detail: "Marked verified by super-admin",
  });
  revalidatePath("/platform/users");
  return { success: `${target.email} is now verified` };
}

export async function resetGlobalUserTwoStep(formData: FormData) {
  const loaded = await loadTarget(formData);
  if (!loaded) return { message: "That account can't be changed." };
  const { admin, target } = loaded;
  const [row] = await db.select({ enabled: users.totpEnabledAt }).from(users).where(eq(users.id, target.id));
  if (!row?.enabled) return { message: "Two-step login isn't on for this account." };
  await db.batch([
    db.update(users).set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null }).where(eq(users.id, target.id)),
    db.delete(recoveryCodes).where(eq(recoveryCodes.userId, target.id)),
  ]);
  await logSecurityEvent({
    type: "totp_reset",
    userId: admin.id,
    email: target.email,
    detail: "Super-admin reset two-step login",
  });
  await notify({
    tenantId: null,
    tenantName: "ResearchHub",
    userIds: [target.id],
    actorId: admin.id,
    message: "A platform admin turned off two-step login for your account. You can set it up again on your account page.",
    link: "/account/two-step",
  });
  sendNoticeLater(target.email, "Two-step login was reset", [
    "A platform admin turned off two-step login for your account, so logging in now needs only your password.",
    "You can set it up again from your account page. If you didn't ask for this, contact support.",
  ]);
  revalidatePath("/platform/users");
  return { success: `Two-step login reset for ${target.email}` };
}

export async function setSuperAdmin(formData: FormData) {
  const loaded = await loadTarget(formData);
  if (!loaded) return { message: "That account can't be changed." };
  const { admin, target } = loaded;
  const promote = formData.get("isSuperAdmin") === "true";
  if (target.isSuperAdmin === promote) return { success: "Unchanged" };

  if (!promote) {
    const [active] = await db
      .select({ n: count() })
      .from(users)
      .where(and(eq(users.isSuperAdmin, true), eq(users.disabled, false)));
    if (active.n <= 1) return { message: "Cannot remove the last active super-admin." };
  }

  await db.update(users).set({ isSuperAdmin: promote }).where(eq(users.id, target.id));
  await logSecurityEvent({
    type: "super_admin_changed",
    userId: admin.id,
    email: target.email,
    detail: promote ? "Promoted to platform super-admin" : "Removed platform super-admin role",
  });
  revalidatePath("/platform/users");
  return { success: promote ? `${target.email} is now a super-admin` : `Removed super-admin from ${target.email}` };
}
