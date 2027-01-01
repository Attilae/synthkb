import {
  checkLabel,
  type CheckRow,
  checkRows,
  type Decided,
  type RackReport as Report,
} from "@/lib/research";
import { sourcePage } from "@/lib/catalog";
import { linkClass } from "./styles";

type Manual = { id: number; source_url: string | null };

/** The sums of a rack, with the page of every value. */
export function RackReport({
  report,
  decided,
  manuals,
  everything,
}: {
  report: Report;
  /** Values the person approved for one question; see /research. */
  decided?: Decided[];
  /** The manuals that the page numbers belong to. */
  manuals: Manual[];
  /** Also the totals without a limit. */
  everything?: boolean;
}) {
  const rows = report.width_hp.rows;
  return (
    <>
      <div className="mt-8 grid gap-x-16 gap-y-9 lg:grid-cols-2">
        {checkRows(report, decided, everything).map((row) => (
          <CheckTable key={row.name} manuals={manuals} row={row} />
        ))}
      </div>
      {rows && rows.length > 1 && (
        <section aria-labelledby="places" className="mt-9">
          <h2 id="places" className="heading text-2xl">
            One way to place them
          </h2>
          <ol className="mt-3 space-y-1">
            {rows.map((names, index) => (
              <li key={index}>
                <strong>Row {index + 1}:</strong> {names.join(", ") || "empty"}
              </li>
            ))}
          </ol>
        </section>
      )}
      <p className="mt-9 max-w-[75ch] text-label text-muted">
        The sums are plain arithmetic, not written by an AI model. Pages are counted from the start
        of the PDF. Check the values before you buy or wire anything up.
      </p>
    </>
  );
}

/** How a check with this status looks. */
export const tones = {
  fits: "bg-foreground text-background",
  does_not_fit: "bg-danger-pale text-danger-dark",
  unknown: "bg-panel",
  not_checked: "bg-surface",
};

function CheckTable({
  manuals,
  row: { name, unit, check, modules },
}: {
  manuals: Manual[];
  row: CheckRow;
}) {
  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b-2 pb-3">
        <h2 className="heading text-2xl">{name}</h2>
        <span className={`rounded px-2.5 py-0.5 text-label font-semibold ${tones[check.status]}`}>
          {checkLabel(check)}
        </span>
      </div>
      <ul>
        {modules.map(({ name, quantity, cited, documentId, approved }) => {
          const manual = manuals.find(({ id }) => id === documentId);
          const href = cited ? sourcePage(manual?.source_url, cited.page) : undefined;
          return (
            <li
              key={name}
              className="flex flex-wrap items-baseline justify-between gap-x-5 border-b border-line py-3"
            >
              <span className="min-w-0 wrap-anywhere">
                {quantity > 1 && `${quantity} × `}
                {name}
                {cited && (
                  <span className="block text-muted">
                    {href ? (
                      <a href={href} target="_blank" rel="noreferrer" className={`${linkClass} pointer-coarse:inline-block pointer-coarse:py-2.5`}>
                        Page {cited.page}
                      </a>
                    ) : (
                      `Page ${cited.page}`
                    )}
                    {approved ? ", approved by you" : ", checked by an admin"}
                  </span>
                )}
              </span>
              <strong className="ml-auto text-right">
                {cited ? `${Math.abs(cited.value) * quantity} ${unit}` : "Not stated"}
              </strong>
            </li>
          );
        })}
      </ul>
      <p className="flex justify-between gap-5 pt-3 text-lg font-bold">
        <span>{check.not_stated.length > 0 ? "At least" : "Together"}</span>
        <span>
          {check.used} {check.available !== null && `of ${check.available} `}
          {unit}
        </span>
      </p>
    </section>
  );
}
