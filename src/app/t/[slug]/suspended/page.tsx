import Link from "next/link";
import { requireTenantAccess } from "@/lib/tenant";
import { Card, PageHeader } from "@/components/ui";

export const metadata = { title: "Workspace suspended" };

export default async function SuspendedPage({ params }: PageProps<"/t/[slug]/suspended">) {
  const { slug } = await params;
  const ctx = await requireTenantAccess(slug, { allowSuspended: true });

  return (
    <>
      <PageHeader title={`${ctx.tenant.name} is suspended`} />
      <Card>
        <p className="text-sm text-slate-700">
          Access to this workspace is temporarily suspended by the platform administrator. Your data is safe, and you can still use your other workspaces.
        </p>
        <Link href="/workspaces" className="mt-4 inline-block text-sm font-medium text-indigo-600 hover:text-indigo-700">
          ← Back to your workspaces
        </Link>
      </Card>
    </>
  );
}
