"use client";

import { useActionState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage } from "@/components/ui";
import { inviteTenantMember } from "./actions";

export function InviteMemberForm({ tenantSlug }: { tenantSlug: string }) {
  const [state, formAction, pending] = useActionState(inviteTenantMember, undefined);
  useResultToast(state, { inlineErrors: true });

  return (
    <form action={formAction} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <div className="min-w-[240px] flex-1">
        <Field
          label="Invite by email"
          name="email"
          type="email"
          placeholder="colleague@university.edu"
          defaultValue={state?.values?.email}
          errors={state?.errors?.email}
          required
        />
      </div>
      <label className="text-sm">
        <span className="block font-medium text-slate-700">Role</span>
        <select
          name="role"
          defaultValue={state?.values?.role ?? "researcher"}
          className="mt-1 block rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900"
        >
          <option value="researcher">Researcher</option>
          <option value="supervisor">Supervisor</option>
          <option value="admin">Admin</option>
        </select>
      </label>
      <Button type="submit" disabled={pending}>
        {pending ? "Inviting..." : "Send invite"}
      </Button>
      {state?.message && (
        <div className="w-full">
          <FormMessage error={state.message} />
        </div>
      )}
    </form>
  );
}
