"use client";
import { useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { syncItem, type SyncResult } from "./zotero-actions";
type Base = { slug: string; actor: string };
type Linked = {
  id: string;
  remote: string;
  revision: number;
  title: string;
  doi: string;
  notes: { id: string; revision: number; body: string }[];
};
const input = "block rounded border border-slate-300 p-2 w-full bg-surface";
export function ZoteroImport(props: Base) {
  return <Controls {...props} />;
}
export function ZoteroSync(props: Base & Linked) {
  return <Controls key={props.revision} {...props} item={props} />;
}
function Controls({ slug, actor, item }: Base & { item?: Linked }) {
  const toast = useToast();
  const [state, set] = useState<SyncResult>({});
  const [busy, start] = useTransition();
  return (
    <details className="open:w-full">
      <summary className={"cursor-pointer font-medium text-indigo-700 " + (item ? "" : "p-3")}>
        {item ? "Sync with Zotero" : "Import from Zotero"}
      </summary>
      <form
        method="post"
        className="my-3 max-w-xl space-y-3 rounded-xl border border-slate-200 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          const fd = new FormData(event.currentTarget);
          (event.currentTarget.elements.namedItem("token") as HTMLInputElement).value = "";
          start(async () => {
            try {
              const result = await syncItem(slug, actor, item?.id ?? "", item?.revision ?? 0, fd);
              set(result);
              if (result.success) toast.success(result.success);
            } catch {
              set({ message: "Connection failed. Retry sync." });
            }
          });
        }}
      >
        <p>
          Single-item pilot · Imports citation details and up to 25 child notes as plain text into your private library.
          Your API key is used for this request only.
        </p>
        {item ? (
          <>
            <p>{item.remote}</p>
            <label>
              Title
              <input className={input} name="title" defaultValue={item.title} required />
            </label>
            <label>
              DOI
              <input className={input} name="doi" defaultValue={item.doi} />
            </label>
            {!!item.notes.length && (
              <fieldset>
                <legend>Send selected linked note edits as plain text. This replaces rich formatting.</legend>
                {item.notes.map((n) => (
                  <label key={n.id} className="block truncate">
                    <input type="checkbox" name={"push-" + n.id} value={n.revision} /> {n.body.slice(0, 120)}
                  </label>
                ))}
              </fieldset>
            )}
            <label className="block">
              <input name="confirm" type="checkbox" /> Send title, DOI and selected note edits to {item.remote}. Other
              library members may see them.
            </label>
          </>
        ) : (
          <>
            <select name="library" className={input} aria-label="Zotero library">
              <option value="users">Personal library</option>
              <option value="groups">Group library</option>
            </select>
            <label>
              Numeric user or group ID
              <input className={input} name="number" required pattern="[1-9][0-9]*" />
            </label>
            <label>
              Item key
              <input className={input} name="key" minLength={8} maxLength={8} required />
            </label>
          </>
        )}
        {state.conflicts?.map((c) => (
          <fieldset key={c.name} className="break-words rounded bg-amber-50 p-2">
            <legend>{c.name}</legend>
            <label className="block">
              <input required type="radio" name={c.name} value="local" /> Keep mine · {c.local}
            </label>
            <label className="block">
              <input required type="radio" name={c.name} value="remote" /> Use Zotero · {c.remote}
            </label>
          </fieldset>
        ))}
        <label>
          Zotero API key
          <input className={input} type="password" autoComplete="off" name="token" required />
        </label>
        <button className="rounded bg-indigo-600 px-3 py-2 text-white" disabled={busy}>
          {busy ? "Connecting…" : item ? "Sync item" : "Import item"}
        </button>
        <p role="status">{state.message || state.success}</p>
      </form>
    </details>
  );
}
