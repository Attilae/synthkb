"use client";

import { type ReactNode, useActionState } from "react";
import {
  buttonClass,
  dangerButtonClass,
  errorClass,
  fieldClass,
  inputClass,
  outlineButtonClass,
} from "@/components/styles";
import type { CatalogItem } from "@/lib/catalog";
import { type ManualRequest, requestTitle } from "@/lib/requests";
import { itemTitle } from "@/lib/uploads";
import { decide } from "./actions";

/** Give it a key per request, so nothing typed for one carries over to the next. */
export function Decisions({
  request,
  others,
  items,
}: {
  request: ManualRequest;
  others: ManualRequest[];
  items: CatalogItem[];
}) {
  const id = request.id;
  if (request.status === "declined") {
    return (
      <Choice id={id} action="accept" button="Accept it after all" style={buttonClass}>
        <p>Its votes were kept. Accepting puts it back on the list.</p>
      </Choice>
    );
  }
  return (
    <>
      {request.status === "open" && (
        <Choice id={id} action="accept" button="Accept" style={buttonClass}>
          <p>Tells people that we are looking for this manual.</p>
        </Choice>
      )}
      <Choice id={id} action="fulfil" button="Link to the item" style={outlineButtonClass}>
        <label className={fieldClass}>
          We have it under another name
          <select name="item_id" className={inputClass}>
            <option value="">Choose an item</option>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {itemTitle(item)}
              </option>
            ))}
          </select>
        </label>
      </Choice>
      <Choice id={id} action="merge" button="Merge" style={outlineButtonClass}>
        <label className={fieldClass}>
          Same as another request
          <select name="into" className={inputClass}>
            <option value="">Choose a request</option>
            {others.map((other) => (
              <option key={other.id} value={other.id}>
                {requestTitle(other)}
              </option>
            ))}
          </select>
          <span className="font-normal text-muted">Its votes move there, once per person.</span>
        </label>
      </Choice>
      <Choice id={id} action="decline" button="Decline" style={dangerButtonClass}>
        <label className={fieldClass}>
          Why are you declining it?
          <textarea name="reason" rows={2} maxLength={2000} className={inputClass} />
          <span className="font-normal text-muted">Everyone who voted will see this.</span>
        </label>
      </Choice>
    </>
  );
}

function Choice({
  id,
  action,
  button,
  style,
  children,
}: {
  id: number;
  action: string;
  button: string;
  style: string;
  children: ReactNode;
}) {
  const [error, submit, pending] = useActionState(decide, "");
  return (
    <form action={submit} className="flex flex-col items-start gap-3 border-t border-line pt-5">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
      <div className="w-full">{children}</div>
      {error && !pending && (
        <p role="alert" className={errorClass}>
          {error}
        </p>
      )}
      <button type="submit" disabled={pending} className={style}>
        {pending ? "Saving…" : button}
      </button>
    </form>
  );
}
