"use client";

import { useActionState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage } from "@/components/ui";
import { createPlatformTenant } from "./actions";

export function CreateTenantForm() {
  const [state, formAction, pending] = useActionState(createPlatformTenant, undefined);
  useResultToast(state, { inlineErrors: true });

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <FormMessage error={state?.message} />
      </div>
      <Field label="Workspace name" name="name" placeholder="Bioinformatics Lab" defaultValue={state?.values?.name} errors={state?.errors?.name} required />
      <Field label="Workspace URL slug" name="slug" placeholder="bio-lab" defaultValue={state?.values?.slug} errors={state?.errors?.slug} required />
      <Field label="Description (optional)" name="description" defaultValue={state?.values?.description} errors={state?.errors?.description} />
      <Field
        label="Initial admin email (optional)"
        name="adminEmail"
        type="email"
        placeholder="Defaults to your own account"
        defaultValue={state?.values?.adminEmail}
        errors={state?.errors?.adminEmail}
      />
      <div className="sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Creating..." : "Create workspace"}
        </Button>
      </div>
    </form>
  );
}
