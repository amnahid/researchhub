"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { tenants, users } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/auth";
import type { FormState } from "@/lib/form-state";
import { getPlatformSettings, resolvePrimaryTenant } from "@/lib/platform-settings";
import { logSecurityEvent } from "@/lib/security-log";
import { createTenantWithAdmin, TenantSlugSchema } from "@/lib/tenant-core";

const CreateTenantSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  slug: TenantSlugSchema,
  description: z.string().trim().max(200),
  adminEmail: z.union([z.email("Enter a valid email address").max(254).trim().toLowerCase(), z.literal("")]),
});

export async function createPlatformTenant(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireSuperAdmin();
  const settings = await getPlatformSettings();
  if (!settings.multiTenantEnabled) {
    return { message: "Re-enable multi-tenant mode on Platform overview before creating another workspace." };
  }
  const values = {
    name: String(formData.get("name") ?? ""),
    slug: String(formData.get("slug") ?? ""),
    description: String(formData.get("description") ?? ""),
    adminEmail: String(formData.get("adminEmail") ?? ""),
  };
  const parsed = CreateTenantSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };

  let creatorId = admin.id;
  if (parsed.data.adminEmail) {
    const [target] = await db
      .select({ id: users.id, disabled: users.disabled })
      .from(users)
      .where(eq(users.email, parsed.data.adminEmail));
    if (!target || target.disabled) {
      return { errors: { adminEmail: ["No active user account uses that email address"] }, values };
    }
    creatorId = target.id;
  }

  const res = await createTenantWithAdmin({
    name: parsed.data.name,
    slug: parsed.data.slug,
    description: parsed.data.description || null,
    creatorId,
  });
  if (!res.ok) {
    return {
      errors: { slug: [res.reason === "slug_taken" ? "That workspace URL is already taken" : "Choose a valid slug"] },
      values,
    };
  }

  await logSecurityEvent({
    tenantId: res.tenant.id,
    type: "tenant_created",
    userId: admin.id,
    email: admin.email,
    detail: `Platform created workspace ${res.tenant.slug}`,
  });

  revalidatePath("/platform");
  revalidatePath("/platform/tenants");
  return { success: `Workspace "${res.tenant.name}" created` };
}

export async function setTenantStatus(formData: FormData): Promise<FormState> {
  const admin = await requireSuperAdmin();
  const tenantId = z.string().min(1).max(100).safeParse(formData.get("tenantId"));
  const status = z.enum(["active", "suspended"]).safeParse(formData.get("status"));
  if (!tenantId.success || !status.success) return { message: "Invalid request." };

  const [target] = await db
    .select({ id: tenants.id, slug: tenants.slug, status: tenants.status })
    .from(tenants)
    .where(eq(tenants.id, tenantId.data));
  if (!target) return { message: "Workspace not found." };
  if (target.status === status.data) return { success: "Status unchanged" };

  if (status.data === "suspended") {
    const settings = await getPlatformSettings();
    if (!settings.multiTenantEnabled) {
      const primary = await resolvePrimaryTenant(settings);
      if (primary?.id === target.id) {
        return {
          message:
            "Cannot suspend the primary workspace while single-tenant mode is active. Switch to multi-tenant mode or choose another primary workspace first.",
        };
      }
    }
  }

  await db
    .update(tenants)
    .set({ status: status.data, updatedAt: new Date() })
    .where(eq(tenants.id, target.id));

  await logSecurityEvent({
    tenantId: target.id,
    type: status.data === "suspended" ? "tenant_suspended" : "tenant_reactivated",
    userId: admin.id,
    email: admin.email,
    detail: `Workspace ${target.slug} set to ${status.data}`,
  });

  revalidatePath("/platform");
  revalidatePath("/platform/tenants");
  return { success: `${target.slug} is now ${status.data}` };
}
