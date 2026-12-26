// =============================================================
// NEW PROJECT — for anyone who manages a group in this tenant
// =============================================================

import Link from "next/link";
import { redirect } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { groupMembers, tenantMemberships, users } from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { managedTenantGroups } from "@/lib/projects";
import { Card, PageHeader, textLinkClass } from "@/components/ui";
import { ProjectForm } from "../project-form";

export const metadata = { title: "New project" };

export default async function NewProjectPage(props: PageProps<"/t/[slug]/projects/new">) {
  const { slug } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const groups = await managedTenantGroups(ctx);
  if (groups.length === 0) redirect(`${ctx.basePath}/forbidden`);

  // Active tenant members of every group this user manages
  const members = await db
    .select({ groupId: groupMembers.groupId, id: users.id, name: users.name })
    .from(groupMembers)
    .innerJoin(
      tenantMemberships,
      and(
        eq(tenantMemberships.tenantId, ctx.tenant.id),
        eq(tenantMemberships.userId, groupMembers.userId),
        eq(tenantMemberships.disabled, false),
      ),
    )
    .innerJoin(users, and(eq(groupMembers.userId, users.id), eq(users.disabled, false)))
    .where(inArray(groupMembers.groupId, groups.map((g) => g.id)))
    .orderBy(asc(users.name));

  const options = groups.map((g) => ({
    ...g,
    members: members.filter((m) => m.groupId === g.id).map(({ id, name }) => ({ id, name })),
  }));

  return (
    <>
      <PageHeader
        title="New project"
        description="Projects belong to a research group. You can add tasks and milestones next."
        actions={
          <Link href={`${ctx.basePath}/projects`} className={textLinkClass}>
            ← All projects
          </Link>
        }
      />
      <Card className="max-w-xl">
        <ProjectForm
          mode="create"
          tenantSlug={ctx.tenant.slug}
          groups={options}
          currentUserId={ctx.user.id}
          areas={ctx.tenant.researchAreas}
        />
      </Card>
    </>
  );
}
