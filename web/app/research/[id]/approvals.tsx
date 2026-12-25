"use client";

import { useActionState } from "react";
import { buttonClass, errorClass, fieldClass, inputClass, linkClass } from "@/components/styles";
import { type Proposal, specNames, specUnit } from "@/lib/research";
import { decide } from "../actions";

type Props = {
  runId: number;
  proposals: (Proposal & { href?: string })[];
};

/** The person decides. Nothing is chosen in advance, so nobody approves by accident. */
export function Approvals({ runId, proposals }: Props) {
  const [state, action, pending] = useActionState(decide.bind(null, runId), {});
  return (
    <form action={action} className="mt-8">
      <ul className="grid gap-6 lg:grid-cols-2">
        {proposals.map(({ call_id, item, field, value, page, quote, href }) => {
          const chosen = state.choices?.[call_id];
          return (
            <li key={call_id}>
              <fieldset className="flex h-full flex-col gap-4 rounded-md border-2 border-foreground p-5">
                {/* Floating puts it inside the border, which a long name would break. */}
                <legend className="float-left text-lg font-bold wrap-anywhere">
                  {item}: {specNames[field].replace(/^./, (first) => first.toLowerCase())}
                </legend>
                <input type="hidden" name="call_id" value={call_id} />
                <figure>
                  <blockquote className="rounded-md bg-panel px-4 py-3 font-medium wrap-break-word">
                    “{quote}”
                  </blockquote>
                  <figcaption className="mt-2 flex flex-wrap justify-between gap-x-6 gap-y-1">
                    <span>
                      <strong>Page {page}</strong> of its manual
                    </span>
                    {href && (
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className={`${linkClass} pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`}
                      >
                        Open page {page} at the maker
                      </a>
                    )}
                  </figcaption>
                </figure>
                <label className={`${fieldClass} max-w-50`}>
                  {specNames[field]} in {specUnit(field)}
                  <input
                    name={`value ${call_id}`}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    key={chosen?.value}
                    defaultValue={chosen?.value ?? value}
                    className={inputClass}
                  />
                </label>
                <div className="mt-auto flex flex-wrap gap-x-7">
                  {[
                    ["yes", "Use it"],
                    ["no", "Don't use it"],
                  ].map(([use, label]) => (
                    <label key={use} className="flex min-h-11 items-center gap-2.5 font-semibold">
                      <input
                        type="radio"
                        name={`use ${call_id}`}
                        value={use}
                        required
                        key={`${use} ${chosen?.use}`}
                        defaultChecked={chosen?.use === use}
                        className="size-5 accent-action"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </li>
          );
        })}
      </ul>
      <button type="submit" disabled={pending} className={`${buttonClass} mt-6`}>
        {pending ? "Going on…" : "Go on with these"}
      </button>
      <p role="alert" className={`mt-4 empty:hidden ${errorClass}`}>
        {!pending && state.error}
      </p>
    </form>
  );
}
