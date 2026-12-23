"use client";

import { type ReactNode, useId, useState } from "react";

/**
 * The list beside a review form. On phones it is above the form, so there it shows only
 * the current entry (the one with a link that has `aria-current`) until it is opened.
 */
export function ReviewList({
  label,
  count,
  empty,
  footer,
  children,
}: {
  label: string;
  count: number;
  empty: string;
  footer?: ReactNode;
  /** One <li> per entry. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const folds = count > 1;
  const closed = folds && !open;
  return (
    <nav aria-label={label} className="border-line lg:border-r">
      {count === 0 && <p className="px-6 py-6 lg:px-5">{empty}</p>}
      <ul
        id={id}
        // Choosing an entry leads to its form, which the open list would push away.
        onClick={(event) => (event.target as HTMLElement).closest("a") && setOpen(false)}
        className={closed ? "max-lg:[&>li:not(:has([aria-current=true]))]:hidden" : undefined}
      >
        {children}
      </ul>
      {folds && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="min-h-12 w-full border-b border-line px-6 text-left font-semibold underline underline-offset-4 lg:hidden"
        >
          {open ? "Hide the others" : `Show all ${count} in this list`}
        </button>
      )}
      {footer && <div className={closed ? "max-lg:hidden" : undefined}>{footer}</div>}
    </nav>
  );
}
