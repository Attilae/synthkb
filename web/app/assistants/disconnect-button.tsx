"use client";

import { useActionState } from "react";
import { outlineButtonClass } from "@/components/styles";
import { disconnectAssistant } from "./actions";

export function DisconnectButton({ client, name }: { client: string; name: string }) {
  const [state, action, pending] = useActionState(disconnectAssistant, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <input type="hidden" name="client" value={client} />
      <p role="alert" className="font-semibold text-danger empty:hidden">
        {!pending && state.error}
      </p>
      <button
        type="submit"
        disabled={pending}
        aria-label={`Disconnect ${name}`}
        className={outlineButtonClass}
      >
        Disconnect
      </button>
    </form>
  );
}
