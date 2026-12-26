// =============================================================
// EDIT PROJECT — managers only (tenant admin or the group's supervisor)
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireTenantAccess } from "@/lib/tenant";
import { getTenantProjectAccess } from "@/lib/projects";
import { Card, PageHeader, textLinkClass } from "@/components/ui";
import { ProjectForm } from "../../project-form";

export const metadata = { title: "Edit project" };

export default async function EditProjectPage(props: PageProps<"/t/[slug]/projects/[id]/edit">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantProjectAccess(ctx, id);
  if (!access) notFound();
  if (!access.canManage) redirect(`${ctx.basePath}/forbidden`);
  const { project } = access;

  return (
    <>
      <PageHeader
        title="Edit project"
        description={project.title}
        actions={
          <Link href={`${ctx.basePath}/projects/${project.id}`} className={textLinkClass}>
            ← Back to project
          </Link>
        }
      />
      <Card className="max-w-xl">
        <ProjectForm
          mode="edit"
          tenantSlug={ctx.tenant.slug}
          project={project}
          areas={ctx.tenant.researchAreas}
        />
      </Card>
    </>
  );
}
