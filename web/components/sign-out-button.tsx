"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { authClient } from "@/lib/auth-client";

export function SignOutButton() {
  const router = useRouter();
  const button = useRef<HTMLButtonElement>(null);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    const { error } = await authClient.signOut().catch(() => ({ error: true }));
    setFailed(Boolean(error));
    if (error) return;
    button.current?.closest<HTMLElement>("[popover]")?.hidePopover();
    router.push("/");
    router.refresh();
  }

  return (
    <button
      ref={button}
      type="button"
      onClick={signOut}
      className="min-h-11 text-left underline underline-offset-4"
    >
      {failed ? "Sign out failed, try again" : "Sign out"}
    </button>
  );
}
