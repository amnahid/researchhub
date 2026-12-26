// =============================================================
// NEW SYSTEMATIC REVIEW — any member of a group in this tenant
// can start an exploratory review workspace.
// =============================================================

import Link from "next/link";
import { redirect } from "next/navigation";
import { requireTenantAccess } from "@/lib/tenant";
import { reviewableTenantGroups } from "@/lib/reviews";
import { textParam } from "@/lib/url";
import { Card, PageHeader, textLinkClass } from "@/components/ui";
import { ReviewCreateForm } from "./review-create-form";

export const metadata = { title: "New systematic review" };

export default async function NewReviewPage(props: PageProps<"/t/[slug]/reviews/new">) {
  const { slug } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const groups = await reviewableTenantGroups(ctx);
  if (groups.length === 0) redirect(`${ctx.basePath}/forbidden`);

  const search = await props.searchParams;
  const requestedGroup = textParam(search.group);
  const defaultGroupId = groups.find((g) => g.id === requestedGroup)?.id;

  return (
    <>
      <PageHeader
        title="New systematic review"
        description="Begin in the exploratory phase to investigate debates, gaps, and existing reviews before locking a formal protocol."
        actions={
          <Link href={`${ctx.basePath}/reviews`} className={textLinkClass}>
            ← All reviews
          </Link>
        }
      />
      <Card className="max-w-2xl">
        <ReviewCreateForm
          tenantSlug={ctx.tenant.slug}
          groups={groups}
          areas={ctx.tenant.researchAreas}
          defaultGroupId={defaultGroupId}
        />
      </Card>
    </>
  );
}
