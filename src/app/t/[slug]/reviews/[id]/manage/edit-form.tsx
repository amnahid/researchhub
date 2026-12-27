"use client";

import { startTransition, useActionState, type ReactNode } from "react";
import { useToast } from "@/components/toast";
import { editRecord } from "./actions";

// Dispatch without a native form reset so a validation error never discards a draft.
// The parent remounts only when the saved row or its position changes.
export function EditForm({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [error, submit, pending] = useActionState(async (_previous: string, data: FormData) => {
    const result = await editRecord(data);
    if (result.message) return result.message;
    toast.success("Changes saved");
    return "";
  }, "");
  return (
    <form
      className="mt-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        const data = new FormData(event.currentTarget);
        startTransition(() => submit(data));
      }}
    >
      <fieldset disabled={pending} className="min-w-0">
        {children}
      </fieldset>
      {error && (
        <p role="alert" className="mt-2 text-sm text-rose-700">
          {error}
        </p>
      )}
      {pending && (
        <p role="status" className="mt-2 text-sm">
          Saving…
        </p>
      )}
    </form>
  );
}
