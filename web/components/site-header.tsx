import Link from "next/link";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/session";
import { SignOutButton } from "./sign-out-button";

export function SiteHeader() {
  return (
    <header className="mx-auto flex w-full max-w-2xl items-center justify-between gap-4 px-6 py-4 text-sm">
      <Link href="/" className="font-semibold">
        Synth KB
      </Link>
      <nav className="flex min-h-5 items-center gap-4">
        <Suspense>
          <Account />
        </Suspense>
      </nav>
    </header>
  );
}

async function Account() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <>
        <Link href="/sign-in">Sign in</Link>
        <Link href="/sign-up">Create account</Link>
      </>
    );
  }
  return (
    <>
      {user.role === "admin" && <Link href="/admin">Admin</Link>}
      <span className="max-w-40 truncate text-zinc-600 dark:text-zinc-400">{user.name}</span>
      <SignOutButton />
    </>
  );
}
