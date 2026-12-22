"use client";

import { useActionState } from "react";
import { errorClass, fieldClass, inputClass, outlineButtonClass } from "@/components/styles";
import { saveAliases } from "./actions";

export function AliasForm({ itemId, aliases }: { itemId: number; aliases: string[] }) {
  const [state, action, pending] = useActionState(saveAliases, {});
  const text = state.text ?? aliases.join("\n");
  return (
    <form action={action} className="flex w-full max-w-md flex-col items-start gap-3">
      <input type="hidden" name="item_id" value={itemId} />
      <label className={`${fieldClass} w-full`}>
        Other names, one per line
        <textarea
          name="aliases"
          rows={3}
          // A new key, so the field shows what was saved.
          key={text}
          defaultValue={text}
          className={inputClass}
        />
        <span className="font-normal text-muted">
          Nicknames and short forms people use. Avoid ordinary words: every question with that word
          would be taken to be about this item.
        </span>
      </label>
      {state.error && !pending && (
        <p role="alert" className={errorClass}>
          {state.error}
        </p>
      )}
      <div className="flex items-center gap-4">
        <button type="submit" disabled={pending} className={outlineButtonClass}>
          {pending ? "Saving…" : "Save names"}
        </button>
        <span role="status">{!pending && state.saved && "Saved."}</span>
      </div>
    </form>
  );
}
