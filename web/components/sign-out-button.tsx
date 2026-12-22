"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

export function SignOutButton() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);

  async function signOut() {
    const { error } = await authClient.signOut().catch(() => ({ error: true }));
    setFailed(Boolean(error));
    if (error) return;
    router.push("/");
    router.refresh();
  }

  return (
    <button type="button" onClick={signOut} className="min-h-11 underline underline-offset-4">
      {failed ? "Sign out failed, try again" : "Sign out"}
    </button>
  );
}
