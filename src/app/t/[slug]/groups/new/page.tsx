// =============================================================
// NEW GROUP (tenant admins only)
// =============================================================

import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { tenantMemberships, users } from "@/db/schema";
import { requireTenantRole } from "@/lib/tenant";
import { Card, PageHeader } from "@/components/ui";
import { NewGroupForm } from "./new-group-form";

export const metadata = { title: "New group" };

export default async function NewGroupPage(props: PageProps<"/t/[slug]/groups/new">) {
  const { slug } = await props.params;
  const ctx = await requireTenantRole(slug, "admin");

  const supervisors = await db
    .select({ id: users.id, name: users.name })
    .from(tenantMemberships)
    .innerJoin(users, eq(tenantMemberships.userId, users.id))
    .where(
      and(
        eq(tenantMemberships.tenantId, ctx.tenant.id),
        eq(tenantMemberships.role, "supervisor"),
        eq(tenantMemberships.disabled, false),
        eq(users.disabled, false),
      ),
    )
    .orderBy(asc(users.name));

  return (
    <>
      <PageHeader
        title="New research group"
        description="The supervisor you choose becomes the group's lead."
        actions={
          <Link href={`${ctx.basePath}/groups`} className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
            ← All groups
          </Link>
        }
      />
      <Card className="max-w-xl">
        <NewGroupForm tenantSlug={ctx.tenant.slug} supervisors={supervisors} />
      </Card>
    </>
  );
}
