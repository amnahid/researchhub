// =============================================================
// NEW SUBMISSION — any member of a research group in this tenant
// can start a paper.
// =============================================================

import Link from "next/link";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { groupMembers, researchGroups } from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { Card, PageHeader, textLinkClass } from "@/components/ui";
import { loadGroupChoices, loadVenueChoices } from "../load-choices";
import { SubmissionForm } from "../submission-form";

export const metadata = { title: "New submission" };

export default async function NewSubmissionPage(props: PageProps<"/t/[slug]/submissions/new">) {
  const { slug } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const allowedGroups =
    ctx.membership.role === "admin"
      ? await db
          .select({ groupId: researchGroups.id })
          .from(researchGroups)
          .where(eq(researchGroups.tenantId, ctx.tenant.id))
      : await db
          .select({ groupId: groupMembers.groupId })
          .from(groupMembers)
          .innerJoin(researchGroups, eq(groupMembers.groupId, researchGroups.id))
          .where(and(eq(groupMembers.userId, ctx.user.id), eq(researchGroups.tenantId, ctx.tenant.id)));
  if (allowedGroups.length === 0) redirect(`${ctx.basePath}/forbidden`);

  const [groups, venues] = await Promise.all([
    loadGroupChoices(
      ctx.tenant.id,
      allowedGroups.map((m) => m.groupId),
    ),
    loadVenueChoices(ctx.tenant.id),
  ]);

  return (
    <>
      <PageHeader
        title="New submission"
        description="Start tracking a paper. You can upload the manuscript on the next page."
        actions={
          <Link href={`${ctx.basePath}/submissions`} className={textLinkClass}>
            ← All submissions
          </Link>
        }
      />
      <Card className="max-w-2xl">
        <SubmissionForm
          tenantSlug={ctx.tenant.slug}
          groups={groups}
          venues={venues}
          areas={ctx.tenant.researchAreas}
          currentUserId={ctx.user.id}
        />
      </Card>
    </>
  );
}
