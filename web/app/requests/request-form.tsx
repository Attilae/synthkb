"use client";

import Link from "next/link";
import { useActionState } from "react";
import { buttonClass, errorClass, fieldClass, strongInputClass } from "@/components/styles";
import { requestManual } from "./actions";

export function RequestForm() {
  const [state, action, pending] = useActionState(requestManual, {});
  return (
    <form action={action}>
      <div className="grid items-end gap-4 sm:grid-cols-[1fr_1fr_auto]">
        <label className={fieldClass}>
          Maker
          <input
            name="maker"
            required
            maxLength={100}
            autoComplete="off"
            placeholder="Korg"
            // A new key, so the field takes its text back after an error.
            key={state.maker}
            defaultValue={state.maker}
            className={strongInputClass}
          />
        </label>
        <label className={fieldClass}>
          Name
          <input
            name="name"
            required
            maxLength={100}
            autoComplete="off"
            placeholder="Minilogue"
            key={state.name}
            defaultValue={state.name}
            className={strongInputClass}
          />
        </label>
        <button type="submit" disabled={pending} className={buttonClass}>
          {pending ? "Sending…" : "Request it"}
        </button>
      </div>
      <p role="status" className="mt-3 font-semibold wrap-anywhere empty:hidden">
        {!pending && state.done}
        {!pending && state.itemId !== undefined && (
          <>
            {" "}
            <Link href={`/items/${state.itemId}`} className="underline underline-offset-4">
              Open its page
            </Link>
          </>
        )}
      </p>
      <p role="alert" className={`mt-3 wrap-anywhere empty:hidden ${errorClass}`}>
        {!pending && state.error}
      </p>
    </form>
  );
}
