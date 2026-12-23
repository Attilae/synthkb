"use client";

import Link from "next/link";
import { useActionState, useId } from "react";
import { ask } from "@/app/answers/actions";
import { MAX_QUESTION } from "@/lib/answers";
import { buttonClass, errorClass, strongInputClass } from "./styles";

type Props = {
  label: string;
  signedIn: boolean;
  /** Ask about this item only. */
  itemId?: number;
  question?: string;
  placeholder?: string;
};

export function AskForm({ label, signedIn, itemId, question, placeholder }: Props) {
  const [state, action, pending] = useActionState(ask, {});
  // Next.js can keep the previous page in the DOM, so a fixed id would repeat.
  const id = useId();
  return (
    <form action={action}>
      <label htmlFor={id} className="text-label font-semibold">
        {label}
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
          placeholder={placeholder}
          // A new key, so the field takes the question back after an error.
          key={state.question}
          defaultValue={state.question ?? question}
          disabled={!signedIn}
          className={`${strongInputClass} min-h-14 text-lg disabled:opacity-60`}
        />
        {itemId !== undefined && <input type="hidden" name="item_id" value={itemId} />}
        <button
          type="submit"
          disabled={pending || !signedIn}
          className={`${buttonClass} min-h-14 shrink-0 sm:min-w-30`}
        >
          {pending ? "Asking…" : "Ask"}
        </button>
      </div>
      {/* Always there, so a message does not push the page down. Keep AskPlaceholder as tall. */}
      <div className="mt-3 min-h-6">
        {!signedIn && (
          <p>
            <Link href="/sign-in" className="font-semibold underline underline-offset-4">
              Sign in
            </Link>{" "}
            to ask. Browsing is open to everyone.
          </p>
        )}
        <p role="status" className="empty:hidden">
          {pending && "Reading the manuals. This takes a few seconds."}
        </p>
        <p role="alert" className={`empty:hidden ${errorClass}`}>
          {!pending && state.error}
        </p>
      </div>
    </form>
  );
}
