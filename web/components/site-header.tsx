import Link from "next/link";
import { Suspense } from "react";
import { signUpIsOpen } from "@/lib/invite-plugin";
import { getCurrentUser } from "@/lib/session";
import { NavLink } from "./nav-link";
import { SignOutButton } from "./sign-out-button";

const group = "flex flex-col md:flex-row md:flex-wrap md:items-center md:gap-x-5";

/**
 * One row at every width, so nothing below moves when the account arrives. On phones
 * the links are a popover, which opens before any script has loaded.
 */
export function SiteHeader() {
  return (
    <header className="mx-auto flex w-full max-w-[1400px] items-center justify-between gap-x-9 px-6 py-2.5">
      <Link
        href="/"
        className="inline-flex min-h-11 shrink-0 items-center text-xl font-extrabold [font-stretch:118%]"
      >
        Synth KB
      </Link>
      <button
        type="button"
        popoverTarget="site-menu"
        className="min-h-11 rounded-md border-2 border-foreground px-4 text-label font-semibold md:hidden"
      >
        Menu
      </button>
      {/* `absolute` places the open menu below the header, also on a scrolled page. */}
      <nav
        id="site-menu"
        popover="auto"
        aria-label="Main"
        className="absolute inset-x-0 top-16 bottom-auto w-full border-y-2 border-foreground bg-background px-6 py-3 text-foreground backdrop:bg-foreground/30 md:static md:flex md:min-h-11 md:grow md:flex-wrap md:items-center md:gap-x-5 md:border-0 md:p-0"
      >
        <div className={group}>
          {/* The path is unknown while a dynamic route is prerendered. */}
          <Suspense>
            <NavLink href="/">Browse</NavLink>
            <NavLink href="/racks">Racks</NavLink>
            <NavLink href="/research">Research</NavLink>
            <NavLink href="/requests">Requests</NavLink>
          </Suspense>
        </div>
        <div className={`${group} md:ml-auto`}>
          <Suspense>
            <Account />
          </Suspense>
        </div>
      </nav>
    </header>
  );
}

async function Account() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <>
        <NavLink href="/sign-in" comeBack>
          Sign in
        </NavLink>
        {signUpIsOpen() && (
          <NavLink href="/sign-up" comeBack>
            Create account
          </NavLink>
        )}
      </>
    );
  }
  return (
    <>
      {user.assistants && <NavLink href="/assistants">Assistants</NavLink>}
      <NavLink href="/upload">Upload</NavLink>
      {user.role === "admin" && <NavLink href="/review">Review</NavLink>}
      {/* On tablets it would push the links onto a second row. */}
      <span className="flex min-h-11 items-center text-muted max-md:mt-2 max-md:border-t max-md:border-line max-md:pt-2 md:max-lg:hidden lg:max-w-40">
        <span className="truncate">{user.name}</span>
      </span>
      <SignOutButton />
    </>
  );
}
