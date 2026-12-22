"use client";

import { useId, useState } from "react";
import { linkClass, outlineButtonClass } from "@/components/styles";
import { rate } from "../actions";

export type Quote = {
  kind: "passage" | "spec";
  page: number;
  quote: string;
  item: string;
  href?: string;
};

type Props = {
  answerId: number;
  title: string;
  points: { text: string; quotes: Quote[] }[];
  helpful: boolean | null;
};

/** Keep "60 mA" on one line. */
const keepUnits = (text: string) => text.replace(/(\d) (?=[A-Za-z%]{1,3}\b)/g, "$1\u00a0");

/** The answer, and the quote behind the statement that was picked. */
export function Evidence({ answerId, title, points, helpful }: Props) {
  const [picked, setPicked] = useState({ point: 0, quote: 0 });
  const shown = points[picked.point].quotes[picked.quote];

  return (
    <div className="mx-auto grid w-full max-w-[1400px] items-start gap-x-16 gap-y-10 px-6 py-10 lg:grid-cols-2">
      <div className="min-w-0">
        <h1 className="heading text-4xl wrap-break-word sm:text-5xl">{keepUnits(title)}</h1>
        {points.map(({ text, quotes }, point) => (
          <p key={point} className="mt-6 max-w-[60ch] text-lg wrap-break-word">
            {keepUnits(text)}{" "}
            {quotes.map(({ page }, quote) => (
              <button
                key={quote}
                type="button"
                aria-label={`Show the quote from page ${page}`}
                aria-pressed={point === picked.point && quote === picked.quote}
                onClick={() => setPicked({ point, quote })}
                className="mr-1.5 min-h-7 rounded border border-foreground px-2 align-baseline text-sm font-bold whitespace-nowrap aria-pressed:bg-panel"
              >
                p. {page}
              </button>
            ))}
          </p>
        ))}
        <Rating answerId={answerId} saved={helpful} />
      </div>
      <figure aria-live="polite" className="min-w-0 lg:sticky lg:top-6">
        <blockquote className="rounded-md bg-panel p-6 text-xl font-medium wrap-break-word">
          {shown.kind === "spec" ? shown.quote : `“${shown.quote}”`}
        </blockquote>
        <figcaption className="mt-4 flex flex-wrap justify-between gap-x-6 gap-y-2">
          <span className="wrap-anywhere">
            <strong>Page {shown.page}</strong>, {shown.item} manual
            {shown.kind === "spec" && (
              <span className="block text-muted">
                A saved spec that an admin checked against this page.
              </span>
            )}
          </span>
          {shown.href && (
            <a href={shown.href} target="_blank" rel="noreferrer" className={linkClass}>
              Open page {shown.page} at the maker
            </a>
          )}
        </figcaption>
      </figure>
    </div>
  );
}

function Rating({ answerId, saved }: { answerId: number; saved: boolean | null }) {
  const [helpful, setHelpful] = useState(saved);
  const [message, setMessage] = useState("");
  const labelId = useId();

  async function choose(value: boolean) {
    const previous = helpful;
    setHelpful(value);
    setMessage("");
    const ok = await rate(answerId, value).catch(() => false);
    if (!ok) setHelpful(previous);
    setMessage(ok ? "Thanks, saved." : "That wasn't saved. Try again.");
  }

  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="mt-9 flex flex-wrap items-center gap-3"
    >
      <span id={labelId}>Did this answer your question?</span>
      <span className="flex gap-3">
        {[true, false].map((value) => (
          <button
            key={String(value)}
            type="button"
            aria-pressed={helpful === value}
            onClick={() => choose(value)}
            className={`${outlineButtonClass} aria-pressed:bg-foreground aria-pressed:text-background`}
          >
            {value ? "Yes" : "No"}
          </button>
        ))}
      </span>
      <span role="status">{message}</span>
    </div>
  );
}
