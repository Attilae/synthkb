"use client";

import { useActionState, useId } from "react";
import { buttonClass, errorClass, inputClass } from "@/components/styles";
import { MAX_GOAL } from "@/lib/racks";
import { suggest } from "../actions";

export function SuggestForm({ rackId }: { rackId: number }) {
  const [state, action, pending] = useActionState(suggest.bind(null, rackId), {});
  const id = useId();
  return (
    <form action={action}>
      <label htmlFor={id} className="text-label font-semibold">
        What are you after? You can leave this empty.
      </label>
      <div className="mt-1.5 flex flex-col gap-3 sm:flex-row">
        <input
          id={id}
          name="goal"
          type="text"
          minLength={3}
          maxLength={MAX_GOAL}
          autoComplete="off"
          enterKeyHint="send"
          placeholder="A slow, evolving drone"
          // A new key, so the field takes the text back after an error.
          key={state.goal}
          defaultValue={state.goal}
          className={inputClass}
        />
        <button type="submit" disabled={pending} className={`${buttonClass} shrink-0 sm:min-w-44`}>
          {pending ? "Thinking…" : "Suggest patches"}
        </button>
      </div>
      <div className="mt-3 min-h-6">
        <p role="status" className="empty:hidden">
          {pending && "Reading the manuals and checking every jack. This can take a minute."}
        </p>
        <p role="alert" className={`empty:hidden ${errorClass}`}>
          {!pending && state.error}
        </p>
      </div>
    </form>
  );
}
