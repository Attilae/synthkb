"use client";

import { useState, useTransition } from "react";
import { dangerButtonClass, errorClass, outlineButtonClass } from "@/components/styles";
import { deleteRack } from "../actions";

export function DeleteRack({ rackId }: { rackId: number }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className={`mt-10 ${outlineButtonClass}`}>
        Delete this rack
      </button>
    );
  }
  return (
    <div role="group" aria-label="Delete this rack" className="mt-10">
      <p className="mb-3">This deletes the rack and its patch ideas for good.</p>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          autoFocus
          disabled={pending}
          onClick={() => start(async () => setError((await deleteRack(rackId)) ?? ""))}
          className={dangerButtonClass}
        >
          {pending ? "Deleting…" : "Delete it"}
        </button>
        <button type="button" onClick={() => setAsking(false)} className={outlineButtonClass}>
          Keep it
        </button>
      </div>
      <p role="alert" className={`mt-4 empty:hidden ${errorClass}`}>
        {!pending && error}
      </p>
    </div>
  );
}
