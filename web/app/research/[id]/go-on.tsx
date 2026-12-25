"use client";

import { useActionState } from "react";
import { buttonClass, errorClass } from "@/components/styles";
import { goOn } from "../actions";

export function GoOn({ runId }: { runId: number }) {
  const [error, action, pending] = useActionState(() => goOn(runId), "");
  return (
    <form action={action} className="mt-6">
      <button type="submit" disabled={pending} className={buttonClass}>
        {pending ? "Going on…" : "Go on"}
      </button>
      <p role="alert" className={`mt-4 empty:hidden ${errorClass}`}>
        {!pending && error}
      </p>
    </form>
  );
}
