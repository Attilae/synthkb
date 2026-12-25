"use client";

import { type KeyboardEvent, useId, useState } from "react";
import { dollars, scale } from "@/lib/usage";

export type Series = { name: string; color: string; values: number[] };

const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

const th = "py-2 pl-4 text-right font-semibold first:pl-0 first:text-left";
const td = "border-t border-line py-2 pl-4 text-right tabular-nums";

/** One stacked bar per day, with the same numbers in a table below. */
export function DayChart({
  title,
  dates,
  series,
  unit,
  empty,
}: {
  title: string;
  dates: string[];
  series: Series[];
  unit: "dollars" | "questions";
  empty: string;
}) {
  const heading = useId();
  const [active, setActive] = useState<number | null>(null);
  const show = unit === "dollars" ? dollars : String;
  const totals = dates.map((_, n) => series.reduce((sum, { values }) => sum + values[n], 0));
  const ticks = scale(Math.max(...totals), unit === "questions");
  const top = ticks.at(-1)!;
  const last = dates.length - 1;
  const labelEvery = { 7: 2, 30: 7 }[dates.length] ?? 30;
  const dayName = (n: number) => day.format(new Date(dates[n]));

  function move(event: KeyboardEvent) {
    const from = active ?? last;
    const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: last }[event.key];
    if (event.key === "Escape") setActive(null);
    if (to === undefined) return;
    event.preventDefault();
    setActive(Math.min(last, Math.max(0, to)));
  }

  const readout = active !== null && active <= last && (
    <>
      <p className="font-semibold">
        {dayName(active)}
        {active === last && " (so far)"}
      </p>
      {series.map(({ name, color, values }) => (
        <p key={name} className="flex items-center gap-2 whitespace-nowrap">
          <span aria-hidden className="h-0.5 w-3" style={{ background: color }} />
          <strong>{show(values[active])}</strong> <span className="text-muted">{name}</span>
        </p>
      ))}
      <p className="mt-1 border-t border-line pt-1">
        <strong>{show(totals[active])}</strong> <span className="text-muted">in total</span>
      </p>
    </>
  );

  return (
    <section aria-labelledby={heading} className="min-w-0">
      <h2 id={heading} className="heading border-b-2 pb-3 text-2xl">
        {title}
      </h2>
      {top === 0 ? (
        <p className="py-4">{empty}</p>
      ) : (
        <>
          <ul className="flex flex-wrap gap-x-5 gap-y-1 py-3 text-label">
            {series.map(({ name, color }) => (
              <li key={name} className="flex items-center gap-2">
                <span aria-hidden className="size-3 rounded-sm" style={{ background: color }} />
                {name}
              </li>
            ))}
          </ul>
          <div
            role="group"
            aria-label={`${title}, chart. Use the left and right arrow keys to read each day.`}
            tabIndex={0}
            onKeyDown={move}
            onFocus={(event) => {
              if (event.currentTarget.matches(":focus-visible")) setActive((n) => n ?? last);
            }}
            onBlur={() => setActive(null)}
            onPointerLeave={(event) => event.pointerType === "mouse" && setActive(null)}
            className="relative mt-3 mb-9 ml-16 h-52"
          >
            {ticks.map((tick) => (
              <div
                key={tick}
                aria-hidden
                className="absolute inset-x-0 border-t border-line"
                style={{ bottom: `${(tick / top) * 100}%` }}
              >
                <span className="absolute right-full -translate-y-1/2 pr-2 text-sm whitespace-nowrap text-muted tabular-nums">
                  {show(tick)}
                </span>
              </div>
            ))}
            <div aria-hidden className="absolute inset-0 flex">
              {dates.map((date, n) => (
                <div
                  key={date}
                  onPointerEnter={() => setActive(n)}
                  onPointerDown={() => setActive(n)}
                  className={`relative flex h-full min-w-0 flex-1 justify-center ${dates.length > 30 ? "px-[0.5px] sm:px-px" : "px-px"} ${n === active ? "bg-desk" : ""}`}
                >
                  <div className="flex h-full w-full max-w-6 flex-col-reverse overflow-hidden">
                    {series
                      .filter(({ values }) => values[n] > 0)
                      .map(({ name, color, values }, place, shown) => (
                        <div
                          key={name}
                          className={`shrink-0 bg-clip-padding ${place > 0 ? "min-h-1 border-b-2 border-transparent" : "min-h-0.5"} ${place === shown.length - 1 ? "rounded-t-sm" : ""}`}
                          style={{ backgroundColor: color, height: `${(values[n] / top) * 100}%` }}
                        />
                      ))}
                  </div>
                  {(last - n) % labelEvery === 0 && (
                    <span className={`absolute top-full pt-2 text-sm whitespace-nowrap text-muted ${n === last ? "right-0" : "left-1/2 -translate-x-1/2"}`}>
                      {dayName(n)}
                    </span>
                  )}
                </div>
              ))}
            </div>
            {readout && (
              // Moves by its own width too, so it never leaves the chart.
              <div
                className="pointer-events-none absolute bottom-full z-10 mb-2 rounded-md border-[1.5px] border-foreground bg-background px-3 py-2 text-label"
                style={{
                  left: `${(active! / last) * 100}%`,
                  transform: `translateX(-${(active! / last) * 100}%)`,
                }}
              >
                {readout}
              </div>
            )}
            <div aria-live="polite" className="sr-only">
              {readout}
            </div>
          </div>
          <details>
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-action underline underline-offset-4 hover:text-action-dark">
              Show as a table
            </summary>
            <div className="overflow-x-auto">
              <table className="w-full text-label">
                <thead>
                  <tr>
                    <th scope="col" className={th}>
                      Day
                    </th>
                    {series.map(({ name }) => (
                      <th key={name} scope="col" className={th}>
                        {name}
                      </th>
                    ))}
                    <th scope="col" className={th}>
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {dates
                    .map((date, n) => (
                      <tr key={date}>
                        <th
                          scope="row"
                          className="border-t border-line py-2 text-left font-normal whitespace-nowrap"
                        >
                          {dayName(n)}
                        </th>
                        {series.map(({ name, values }) => (
                          <td key={name} className={td}>
                            {show(values[n])}
                          </td>
                        ))}
                        <td className={`${td} font-semibold`}>{show(totals[n])}</td>
                      </tr>
                    ))
                    .reverse()}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
