import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { turnstileProps } from "@/lib/turnstile-props";
import { Card, PageHeader } from "@/components/ui";
import { NewWorkspaceForm } from "./new-workspace-form";

export const metadata = { title: "Create workspace" };

export default async function NewWorkspacePage() {
  await requireUser();

  return (
    <>
      <PageHeader
        title="Create a workspace"
        description="Start a separate lab or department workspace. You'll become its admin."
      />
      <Card className="max-w-xl">
        <NewWorkspaceForm botCheck={turnstileProps()} />
      </Card>
      <p className="mt-4 text-sm">
        <Link href="/workspaces" className="text-slate-600 hover:text-slate-900">
          ← Back to workspaces
        </Link>
      </p>
    </>
  );
}
