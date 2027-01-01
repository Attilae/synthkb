"use client";

import { useState } from "react";
import { buttonClass, outlineButtonClass } from "@/components/styles";
import { authClient } from "@/lib/auth-client";

export function ConsentForm() {
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function decide(accept: boolean) {
    setPending(true);
    setError(undefined);
    try {
      // The auth client adds the signed query of this page, and then leaves for the
      // address in the answer.
      const result = await authClient.oauth2.consent({ accept });
      if (!result.error) return;
      setError("This request has expired. Connect again from your assistant.");
    } catch {
      setError("Could not reach the server. Try again.");
    }
    setPending(false);
  }

  return (
    <>
      <p role="alert" className="font-semibold text-danger empty:hidden">
        {error}
      </p>
      <div className="flex flex-wrap gap-3">
        <button disabled={pending} onClick={() => decide(true)} className={buttonClass}>
          Allow
        </button>
        <button disabled={pending} onClick={() => decide(false)} className={outlineButtonClass}>
          Don’t allow
        </button>
      </div>
    </>
  );
}
