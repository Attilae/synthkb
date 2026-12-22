"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLink({ href, children }: { href: string; children: string }) {
  const current = usePathname() === href;
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className="inline-flex min-h-11 items-center decoration-3 underline-offset-6 aria-[current=page]:font-bold aria-[current=page]:underline"
    >
      {children}
    </Link>
  );
}
