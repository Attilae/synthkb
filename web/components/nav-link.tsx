"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLink({ href, children }: { href: string; children: string }) {
  const path = usePathname();
  const current = path === href || (href !== "/" && path.startsWith(`${href}/`));
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      // The header stays when the page changes, so the phone menu would stay open.
      onClick={(event) => event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover()}
      className="inline-flex min-h-11 items-center decoration-3 underline-offset-6 aria-[current=page]:font-bold aria-[current=page]:underline"
    >
      {children}
    </Link>
  );
}
