"use client";

import { useActionState, useId, useState } from "react";
import {
  buttonClass,
  dangerButtonClass,
  errorClass,
  fieldClass,
  inputClass,
  outlineButtonClass,
} from "@/components/styles";
import { type Item, itemKinds, itemTitle } from "@/lib/uploads";
import { approve, reject, retry } from "./actions";

function Problem({ children }: { children?: string }) {
  if (!children) return null;
  return (
    <p role="alert" className={errorClass}>
      {children}
    </p>
  );
}

/** Give it a key per submission, so nothing typed for one carries over to the next. */
export function Decision(props: { submissionId: number; itemId: number | null; items: Item[] }) {
  const [rejecting, setRejecting] = useState(false);
  return rejecting ? (
    <Reject submissionId={props.submissionId} cancel={() => setRejecting(false)} />
  ) : (
    <Approve {...props} startReject={() => setRejecting(true)} />
  );
}

function Approve({
  submissionId,
  itemId,
  items,
  startReject,
}: {
  submissionId: number;
  itemId: number | null;
  items: Item[];
  startReject: () => void;
}) {
  const [state, action, pending] = useActionState(approve, {});
  const [choice, setChoice] = useState(itemId === null ? "new" : "existing");
  // Kept in state: React resets a form's own values after its action, even a refused one.
  const [draft, setDraft] = useState({ maker: "", name: "", kind: "module", item: itemId ?? "" });
  const set = (field: keyof typeof draft) => (event: { target: { value: string } }) =>
    setDraft({ ...draft, [field]: event.target.value });
  const radio = "flex min-h-11 items-center gap-2.5";

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="submission_id" value={submissionId} />
      <input type="hidden" name="item" value={choice} />
      <fieldset className="flex flex-col gap-3">
        <legend className="pb-1 text-lg font-bold">Which item is it?</legend>
        <label className={radio}>
          <input
            type="radio"
            checked={choice === "new"}
            onChange={() => setChoice("new")}
            className="size-5 accent-action"
          />
          Add a new item
        </label>
        {choice === "new" && (
          <>
            <div className="grid grid-cols-2 gap-3.5">
              <label className={fieldClass}>
                Maker
                <input
                  name="maker"
                  maxLength={200}
                  value={draft.maker}
                  onChange={set("maker")}
                  className={inputClass}
                />
              </label>
              <label className={fieldClass}>
                Name
                <input
                  name="name"
                  maxLength={200}
                  value={draft.name}
                  onChange={set("name")}
                  className={inputClass}
                />
              </label>
            </div>
            <label className={fieldClass}>
              Kind
              <select name="kind" value={draft.kind} onChange={set("kind")} className={inputClass}>
                {Object.entries(itemKinds).map(([kind, label]) => (
                  <option key={kind} value={kind}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <label className={radio}>
          <input
            type="radio"
            checked={choice === "existing"}
            onChange={() => setChoice("existing")}
            className="size-5 accent-action"
          />
          Use an item we have
        </label>
        {choice === "existing" && (
          <label className={fieldClass}>
            Item
            <select name="item_id" value={draft.item} onChange={set("item")} className={inputClass}>
              <option value="">Choose one</option>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {itemTitle(item)}
                </option>
              ))}
            </select>
          </label>
        )}
      </fieldset>
      <Problem>{pending ? undefined : state.error}</Problem>
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={pending} className={`${buttonClass} grow`}>
          {pending ? "Approving…" : "Approve"}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={startReject}
          className={`${outlineButtonClass} grow`}
        >
          Reject
        </button>
      </div>
    </form>
  );
}

function Reject({ submissionId, cancel }: { submissionId: number; cancel: () => void }) {
  const [state, action, pending] = useActionState(reject, {});
  const hint = useId();
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="submission_id" value={submissionId} />
      <label className={fieldClass}>
        Why are you rejecting it?
        <textarea
          name="reason"
          rows={3}
          maxLength={2000}
          autoFocus
          aria-describedby={hint}
          className={inputClass}
        />
      </label>
      <p id={hint} className="-mt-2 text-[15px] text-muted">
        The person who sent it will see this.
      </p>
      <Problem>{pending ? undefined : state.error}</Problem>
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={pending} className={`${dangerButtonClass} grow`}>
          {pending ? "Rejecting…" : "Reject upload"}
        </button>
        <button type="button" onClick={cancel} className={`${outlineButtonClass} grow`}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function Retry({ submissionId, documentId }: { submissionId: number; documentId: number }) {
  const [state, action, pending] = useActionState(retry, {});
  return (
    <form action={action} className="flex flex-col items-start gap-3">
      <input type="hidden" name="submission_id" value={submissionId} />
      <input type="hidden" name="document_id" value={documentId} />
      <button type="submit" disabled={pending} className={buttonClass}>
        {pending ? "Starting…" : "Try again"}
      </button>
      <Problem>{pending ? undefined : state.error}</Problem>
    </form>
  );
}
