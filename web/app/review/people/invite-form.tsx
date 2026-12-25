"use client";

import { useActionState } from "react";
import { buttonClass, errorClass, fieldClass, inputClass } from "@/components/styles";
import { sendInvite } from "./actions";

export function InviteForm() {
  const [state, action, pending] = useActionState(sendInvite, {});
  return (
    <form action={action} className="flex flex-col items-start gap-4">
      <label className={`${fieldClass} w-full`}>
        Email address
        <input
          name="email"
          type="email"
          required
          autoComplete="off"
          key={state.email}
          defaultValue={state.email}
          className={inputClass}
        />
      </label>
      <button type="submit" disabled={pending} className={buttonClass}>
        {pending ? "Sending…" : "Send invitation"}
      </button>
      <p role="status" className="wrap-anywhere empty:hidden">
        {!pending && state.sent && `Invitation sent to ${state.sent}.`}
      </p>
      <p role="alert" className={`${errorClass} wrap-anywhere empty:hidden`}>
        {!pending && state.error}
      </p>
    </form>
  );
}
