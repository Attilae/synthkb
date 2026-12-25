"use client";

import { useActionState } from "react";
import { FunctionSelect } from "@/components/function-select";
import { errorClass, outlineButtonClass } from "@/components/styles";
import type { ModuleFunction } from "@/lib/functions";
import { saveFunctions } from "./actions";

export function FunctionForm({
  itemId,
  functions: saved,
}: {
  itemId: number;
  functions: ModuleFunction[];
}) {
  const [state, action, pending] = useActionState(saveFunctions, {});
  const functions = state.functions ?? saved;
  return (
    <form action={action} className="flex w-full max-w-md flex-col items-start gap-3">
      <input type="hidden" name="item_id" value={itemId} />
      {/* A new key, so the fields show what was saved. */}
      <div key={functions.join()} className="grid w-full grid-cols-2 items-end gap-3.5">
        <FunctionSelect label="Main function" defaultValue={functions[0]} />
        <FunctionSelect label="Second function" defaultValue={functions[1]} />
      </div>
      {state.error && !pending && (
        <p role="alert" className={errorClass}>
          {state.error}
        </p>
      )}
      <div className="flex items-center gap-4">
        <button type="submit" disabled={pending} className={outlineButtonClass}>
          {pending ? "Saving…" : "Save functions"}
        </button>
        <span role="status">{!pending && state.saved && "Saved."}</span>
      </div>
    </form>
  );
}
