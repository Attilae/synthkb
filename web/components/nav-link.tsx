"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { withNext } from "@/lib/next-path";

export function NavLink({
  href,
  comeBack = false,
  children,
}: {
  href: string;
  /** Return to this page after signing in there. */
  comeBack?: boolean;
  children: string;
}) {
  const path = usePathname();
  const current = path === href || (href !== "/" && path.startsWith(`${href}/`));
  return (
    <Link
      href={comeBack ? withNext(href, path) : href}
      aria-current={current ? "page" : undefined}
      // The header stays when the page changes, so the phone menu would stay open.
      onClick={(event) => event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover()}
      className="inline-flex min-h-11 items-center decoration-3 underline-offset-6 aria-[current=page]:font-bold aria-[current=page]:underline"
    >
      {children}
    </Link>
  );
}
