import { tenantLogoUrl } from "@/lib/settings";
import { requireTenantRole } from "@/lib/tenant";
import { Card, PageHeader } from "@/components/ui";
import { SettingsForm } from "./settings-form";

export const metadata = { title: "Settings" };

export default async function SettingsPage({ params }: PageProps<"/t/[slug]/admin/settings">) {
  const { slug } = await params;
  const ctx = await requireTenantRole(slug, "admin");
  const s = ctx.tenant;

  return (
    <>
      <PageHeader title="Settings" description={`Customize ${s.name}.`} />
      <Card className="max-w-2xl">
        <SettingsForm
          tenantSlug={s.slug}
          settings={{
            labName: s.name,
            labDescription: s.description ?? "",
            accentColor: s.accentColor,
            registrationMode: s.registrationMode,
            allowedDomains: s.allowedDomains.join("\n"),
            venueTypes: s.venueTypes.join("\n"),
            researchAreas: s.researchAreas.join("\n"),
            deadlineWarningDays: String(s.deadlineWarningDays),
            weekStartsOn: String(s.weekStartsOn),
            logoUrl: tenantLogoUrl(s),
          }}
        />
      </Card>
      <p className="mt-6 max-w-2xl rounded-md bg-slate-100 px-4 py-3 text-sm text-slate-600">
        <strong className="font-medium text-slate-800">Fixed on purpose:</strong> task statuses (To do, In progress, In review, Done) and
        priorities (Low, Medium, High) can&apos;t be changed here, because the review workflow, the kanban board and the permission
        rules depend on them.
      </p>
    </>
  );
}
