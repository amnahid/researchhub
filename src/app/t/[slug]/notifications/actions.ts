"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { safeLocalPath } from "@/lib/url";

export async function openNotification(formData: FormData) {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantAccess(slug);
  const id = String(formData.get("notificationId") ?? "");
  const own = and(
    eq(notifications.id, id),
    eq(notifications.userId, ctx.user.id),
    or(eq(notifications.tenantId, ctx.tenant.id), isNull(notifications.tenantId)),
  );

  const [n] = await db.select({ link: notifications.link }).from(notifications).where(own);
  if (!n) redirect(`${ctx.basePath}/notifications`);

  await db.update(notifications).set({ read: true }).where(own);
  revalidatePath(ctx.basePath, "layout");
  redirect(safeLocalPath(n.link, `${ctx.basePath}/notifications`));
}

export async function markAllRead(formData: FormData) {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantAccess(slug);
  await db
    .update(notifications)
    .set({ read: true })
    .where(
      and(
        eq(notifications.userId, ctx.user.id),
        eq(notifications.read, false),
        or(eq(notifications.tenantId, ctx.tenant.id), isNull(notifications.tenantId)),
      ),
    );
  revalidatePath(ctx.basePath, "layout");
}
