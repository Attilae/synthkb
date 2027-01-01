"use client";

import { useActionState } from "react";
import {
  dangerButtonClass,
  errorClass,
  fieldClass,
  inputClass,
  outlineButtonClass,
} from "@/components/styles";
import { changeAccount } from "./actions";

export function AccountActions({
  id,
  name,
  isYou,
  isAdmin,
  blocked,
  assistants,
}: {
  id: string;
  name: string;
  /** Your own role and access to the site can only be changed by another admin. */
  isYou: boolean;
  isAdmin: boolean;
  blocked: boolean;
  assistants: boolean;
}) {
  const [state, action, pending] = useActionState(changeAccount, {});
  return (
    <details>
      <summary className="flex min-h-11 w-fit cursor-pointer items-center font-semibold text-action underline underline-offset-4 wrap-anywhere hover:text-action-dark">
        Manage {name}
      </summary>
      <div className="flex max-w-xl flex-col gap-5 pt-2 pb-3">
        <form action={action} className="flex flex-col items-start gap-3">
          <input type="hidden" name="id" value={id} />
          <input
            type="hidden"
            name="change"
            value={assistants ? "stop_assistants" : "allow_assistants"}
          />
          <p>
            {assistants
              ? "This account can connect assistants, such as Claude. Stopping this also stops the connected ones."
              : "Lets this account connect assistants, such as Claude, which then read the manuals."}
          </p>
          <button type="submit" disabled={pending} className={outlineButtonClass}>
            {assistants ? "Stop assistants" : "Allow assistants"}
          </button>
        </form>
        {!isYou && (
          <>
            <form
              action={action}
              className="flex flex-col items-start gap-3 border-t border-line pt-5"
            >
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="change" value={isAdmin ? "remove_admin" : "make_admin"} />
              <p>Admins can review and delete manuals, invite people and manage accounts.</p>
              <button type="submit" disabled={pending} className={outlineButtonClass}>
                {isAdmin ? "Remove as admin" : "Make admin"}
              </button>
            </form>
            <form
              action={action}
              className="flex flex-col items-start gap-3 border-t border-line pt-5"
            >
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="change" value={blocked ? "unblock" : "block"} />
              {blocked ? (
                <p>Unblocking lets this person sign in again.</p>
              ) : (
                <label className={`${fieldClass} w-full`}>
                  Reason for blocking
                  <input name="reason" required maxLength={500} autoComplete="off" className={inputClass} />
                  <span className="font-normal text-muted">
                    Only admins see this. The person is signed out everywhere; what they added stays.
                  </span>
                </label>
              )}
              <button
                type="submit"
                disabled={pending}
                className={blocked ? outlineButtonClass : dangerButtonClass}
              >
                {blocked ? "Unblock" : "Block"}
              </button>
            </form>
          </>
        )}
        <p role="status" className="empty:hidden">
          {!pending && state.done}
        </p>
        <p role="alert" className={`${errorClass} empty:hidden`}>
          {!pending && state.error}
        </p>
      </div>
    </details>
  );
}
