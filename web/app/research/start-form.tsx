"use client";

import { useActionState, useId } from "react";
import { buttonClass, errorClass, strongInputClass } from "@/components/styles";
import { MAX_QUESTION } from "@/lib/answers";
import { start } from "./actions";

export function StartForm() {
  const [state, action, pending] = useActionState(start, {});
  const id = useId();
  return (
    <form action={action}>
      <label htmlFor={id} className="text-label font-semibold">
        Your question
      </label>
      <div className="mt-1.5 flex flex-col gap-3 sm:flex-row">
        <input
          id={id}
          name="question"
          type="text"
          required
          minLength={3}
          maxLength={MAX_QUESTION}
          autoComplete="off"
          enterKeyHint="send"
          placeholder="Do Rings and Maths fit in 42 HP?"
          // A new key, so the field takes the question back after an error.
          key={state.question}
          defaultValue={state.question}
          className={`${strongInputClass} min-h-14 text-lg`}
        />
        <button
          type="submit"
          disabled={pending}
          className={`${buttonClass} min-h-14 shrink-0 sm:min-w-30`}
        >
          {pending ? "Starting…" : "Start"}
        </button>
      </div>
      <p role="alert" className={`mt-3 empty:hidden ${errorClass}`}>
        {!pending && state.error}
      </p>
    </form>
  );
}
