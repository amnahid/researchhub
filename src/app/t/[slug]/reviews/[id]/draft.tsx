"use client";

import { useActionState, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useToast } from "@/components/toast";
import type { FormState } from "@/lib/form-state";
import type { Draft } from "@/lib/review-workspace";
import { useWorkspace } from "./workspace";

export function useDraftAction(
  key: string,
  action: (prev: FormState, fd: FormData) => Promise<FormState>,
  initial: undefined,
) {
  const { store } = useWorkspace();
  return useActionState(async (prev: FormState, fd: FormData) => {
    if (!(await store.flush(key))) return { message: "Save your private draft before submitting." };
    fd.set("workspaceOwner", store.owner);
    const saved = store.saved.get(key);
    if (saved) fd.set("draftRevision", saved.revision);
    const result = await action(prev, fd);
    if (result?.success && saved && !store.pending.has(key) && store.saved.get(key) === saved) {
      if (key.startsWith("vote:")) store.forget(key);
      else {
        store.stage(key, null);
        void store.flush(key);
      }
    }
    return result;
  }, initial);
}

function controls(form: HTMLFormElement) {
  return Array.from(form.elements).filter(
    (el): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
      (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) &&
      !!el.name &&
      !el.disabled &&
      !["hidden", "file", "password", "submit", "button"].includes(el.type),
  );
}

function snapshot(form: HTMLFormElement) {
  const fields: Draft["base"] = Object.create(null);
  for (const el of controls(form)) {
    const values = (fields[el.name] ??= []);
    if (el instanceof HTMLSelectElement) values.push(...Array.from(el.selectedOptions, (o) => o.value));
    else if (!(el instanceof HTMLInputElement && ["radio", "checkbox"].includes(el.type)) || el.checked)
      values.push(el.value);
  }
  return fields;
}

function restore(form: HTMLFormElement, edits: Draft["edits"]) {
  const positions = new Map<string, number>();
  for (const el of controls(form)) {
    const values = edits[el.name];
    if (!Array.isArray(values)) continue;
    if (el instanceof HTMLInputElement && ["radio", "checkbox"].includes(el.type)) {
      if (el.checked !== values.includes(el.value)) el.click();
    } else {
      const index = positions.get(el.name) ?? 0;
      positions.set(el.name, index + 1);
      if (el instanceof HTMLSelectElement && el.multiple) {
        for (const option of el.options) option.selected = values.includes(option.value);
      } else {
        // Bypass React's value tracker so controlled fields also receive the edit.
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set?.call(el, values[index] ?? "");
      }
      el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    }
  }
}

export function DraftStatus({ name, reserveSpace = false }: { name: string; reserveSpace?: boolean }) {
  const { store, root } = useWorkspace();
  const version = () => store.keyVersion(name);
  useSyncExternalStore(store.subscribe, version, version);
  const marker = useRef<HTMLDivElement>(null);
  const base = useRef<Draft["base"]>({});
  const editing = useRef(false);
  const [needsReview, setRecover] = useState(
    () => !!(store.pending.has(name) ? store.pending.get(name) : store.saved.get(name)),
  );
  const draft = store.pending.has(name) ? store.pending.get(name) : store.saved.get(name);
  const recover = needsReview && !!draft;
  const status = store.statuses.get(name);
  useEffect(() => {
    const form = marker.current!.closest("form")!;
    if (!editing.current) base.current = snapshot(form);
    const locked = recover
      ? Array.from(form.children).filter(
          (node): node is HTMLElement => node instanceof HTMLElement && node !== marker.current && !node.inert,
        )
      : [];
    for (const node of locked) node.inert = true;
    function edit() {
      if (recover) return;
      setRecover(false);
      editing.current = true;
      const current = snapshot(form);
      const edits = Object.fromEntries(
        Object.entries(current).filter(([key, values]) => JSON.stringify(values) !== JSON.stringify(base.current[key])),
      );
      const path = location.pathname.slice(root.length) + location.search;
      const changed = Object.keys(edits);
      const original = Object.fromEntries(changed.map(key => [key, base.current[key] ?? []]));
      store.stage(name, changed.length ? { base: original, edits, path } : null);
    }
    function submit(event: Event) {
      if (recover || store.statuses.get(name)?.startsWith("Draft changed")) {
        event.preventDefault();
        event.stopPropagation();
        marker.current?.focus();
      }
    }
    function reset() {
      if (editing.current) {
        editing.current = false;
        if (store.pending.has(name) ? store.pending.get(name) : store.saved.get(name)) setRecover(true);
        else
          queueMicrotask(() => {
            base.current = snapshot(form);
          });
      }
    }
    form.addEventListener("input", edit);
    form.addEventListener("change", edit);
    form.addEventListener("submit", submit);
    form.addEventListener("reset", reset);
    return () => {
      for (const node of locked) node.inert = false;
      form.removeEventListener("input", edit);
      form.removeEventListener("change", edit);
      form.removeEventListener("submit", submit);
      form.removeEventListener("reset", reset);
      if (store.pending.has(name)) void store.flush(name);
    };
  }, [name, store, root, recover]);
  return (
    <div
      id={"draft-" + name}
      ref={marker}
      tabIndex={-1}
      className={`col-span-full text-xs text-slate-600 ${reserveSpace ? "min-h-4" : "empty:hidden"}`}
      role="status"
    >
      {recover && draft ? (
        <>
          <strong>Private draft available</strong> · Restore or discard before submitting.
          <pre className="whitespace-pre-wrap">
            {Object.entries(draft.edits)
              .map(([k, v]) => k + " · " + v.join(", "))
              .join("\n")}
          </pre>
          <button
            type="button"
            className="mr-4 py-2 text-indigo-700"
            onClick={() => {
              const form = marker.current!.closest("form")!;
              const current = snapshot(form);
              if (Object.keys(draft.edits).some((k) => JSON.stringify(current[k]) !== JSON.stringify(draft.base[k]))) {
                if (
                  !window.confirm(
                    "The form changed since this draft began. Review your edits above. Apply those fields over the current values?",
                  )
                )
                  return;
              }
              if (Object.keys(draft.edits).some((k) => !(k in current))) {
                window.alert(
                  "Some draft fields are unavailable. Open the matching fields or copy the draft text before discarding it.",
                );
                return;
              }
              restore(form, draft.edits);
              editing.current = true;
              setRecover(false);
            }}
          >
            Restore draft
          </button>
          <button
            type="button"
            onClick={() => {
              store.stage(name, null);
              setRecover(false);
            }}
          >
            Discard draft
          </button>
        </>
      ) : (
        status
      )}
      {status === "Private save failed" && (
        <button type="button" className="px-3 py-2 underline" onClick={() => store.flush(name)}>
          Retry save
        </button>
      )}
    </div>
  );
}

export function DraftForm({
  name,
  action,
  success,
  className,
  children,
}: {
  name: string;
  action: (data: FormData) => Promise<FormState | void>;
  success?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const toast = useToast();
  const [result, submit] = useDraftAction(
    name,
    async (_, data) => {
      const response = await action(data);
      if (response?.message || response?.errors) return response;
      const message = response?.success ?? success ?? "Saved";
      toast.success(message);
      return { success: message };
    },
    undefined,
  );
  return (
    <form action={submit} className={className}>
      <DraftStatus name={name} />
      {result?.message && <p role="alert">{result.message}</p>}
      {children}
    </form>
  );
}
