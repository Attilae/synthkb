import Link from "next/link";
import { Suspense } from "react";
import { signUpIsOpen } from "@/lib/invite-plugin";
import { getCurrentUser } from "@/lib/session";
import { NavLink } from "./nav-link";
import { SignOutButton } from "./sign-out-button";

export function SiteHeader() {
  return (
    <header className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-x-7 px-6 py-2.5">
      <Link
        href="/"
        className="inline-flex min-h-11 items-center text-xl font-extrabold [font-stretch:118%]"
      >
        Synth KB
      </Link>
      <nav aria-label="Main" className="flex min-h-11 flex-wrap items-center gap-x-5">
        {/* The path is unknown while a dynamic route is prerendered. */}
        <Suspense>
          <NavLink href="/">Browse</NavLink>
          <NavLink href="/requests">Requests</NavLink>
        </Suspense>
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
        <NavLink href="/sign-in">Sign in</NavLink>
        {signUpIsOpen() && <NavLink href="/sign-up">Create account</NavLink>}
      </>
    );
  }
  return (
    <>
      <NavLink href="/upload">Upload</NavLink>
      {user.role === "admin" && <NavLink href="/review">Review</NavLink>}
      <span className="max-w-40 truncate text-muted">{user.name}</span>
      <SignOutButton />
    </>
  );
}
