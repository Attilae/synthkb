"use client";

import { type CSSProperties, Fragment, useId, useState } from "react";
import { flushSync } from "react-dom";
import { linkClass, outlineButtonClass } from "@/components/styles";
import { rate } from "../actions";

export type Quote =
  | { kind: "passage" | "spec"; page: number; quote: string; item: string; href?: string }
  | { kind: "web"; site: string; title: string; quote: string; href: string };

type Props = {
  title: string;
  /** What to know before reading it. */
  note?: string;
  points: { text: string; quotes: Quote[] }[];
  /** For the question whether it helped. */
  rating?: { answerId: number; saved: boolean | null };
};

/** Keep "60 mA" on one line. */
const keepUnits = (text: string) => text.replace(/(\d) (?=[A-Za-z%]{1,3}\b)/g, "$1\u00a0");

/**
 * The answer, and the quote behind the statement that was picked. On phones the quote
 * is below its statement. On a wide screen the same element moves to the side, so there
 * is never a second copy for a screen reader.
 */
export function Evidence({ title, note, points, rating }: Props) {
  const [picked, setPicked] = useState({ point: 0, quote: 0 });

  function pick(button: HTMLElement, choice: typeof picked) {
    const before = button.getBoundingClientRect().top;
    flushSync(() => setPicked(choice));
    // The quote above may have gone. Keep the button under the finger.
    window.scrollBy({ top: button.getBoundingClientRect().top - before, behavior: "instant" });
  }

  return (
    <div
      // The last row takes the rest, so a long quote does not pull the statements apart.
      style={{ "--rows": 2 * points.length } as CSSProperties}
      className="mx-auto grid w-full max-w-[1400px] gap-x-16 px-6 py-10 [overflow-anchor:none] *:min-w-0 lg:grid-cols-2 lg:grid-rows-[repeat(var(--rows),auto)_1fr] lg:*:col-start-1"
    >
      <div>
        <h1 className="heading text-4xl wrap-break-word sm:text-5xl">{keepUnits(title)}</h1>
        {note && <p className="mt-5 max-w-[60ch] border-l-4 border-foreground pl-4">{note}</p>}
      </div>
      {points.map(({ text, quotes }, point) => {
        const shown = point === picked.point ? quotes[picked.quote] : undefined;
        return (
          <Fragment key={point}>
            <p className="mt-6 max-w-[60ch] text-lg wrap-break-word">
              {keepUnits(text)}{" "}
              {quotes.map((source, quote) => (
                <button
                  key={quote}
                  type="button"
                  aria-label={`Show the quote from ${source.kind === "web" ? source.site : `page ${source.page}`}`}
                  aria-pressed={point === picked.point && quote === picked.quote}
                  onClick={(event) => pick(event.currentTarget, { point, quote })}
                  className="mr-1.5 min-h-7 rounded border border-foreground px-2 align-baseline max-w-full truncate text-sm font-bold whitespace-nowrap aria-pressed:bg-panel pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                >
                  {source.kind === "web" ? source.site : `p. ${source.page}`}
                </button>
              ))}
            </p>
            {/* Also there while empty, or the new quote would not be announced. */}
            <div
              aria-live="polite"
              className={shown && "lg:sticky lg:top-6 lg:col-start-2! lg:row-span-full lg:self-start"}
            >
              {shown && <QuoteFigure quote={shown} />}
            </div>
          </Fragment>
        );
      })}
      {rating && <Rating {...rating} />}
    </div>
  );
}

function QuoteFigure({ quote: source }: { quote: Quote }) {
  const { kind, quote, href } = source;
  return (
    <figure className="max-lg:mt-4">
      <blockquote className="rounded-md bg-panel p-6 text-xl font-medium wrap-break-word max-sm:p-5 max-sm:text-lg">
        {kind === "spec" ? quote : `“${quote}”`}
      </blockquote>
      <figcaption className="mt-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 max-lg:mt-2">
        <span className="wrap-anywhere">
          {source.kind === "web" ? (
            <>
              <strong>{source.site}</strong>, {source.title}
            </>
          ) : (
            <>
              <strong>Page {source.page}</strong>, {source.item} manual
            </>
          )}
          {kind === "spec" && (
            <span className="block text-muted">
              A saved spec that an admin checked against this page.
            </span>
          )}
        </span>
        {href && (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className={`${linkClass} pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`}
          >
            {source.kind === "web" ? "Open this page" : `Open page ${source.page} at the maker`}
          </a>
        )}
      </figcaption>
    </figure>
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
