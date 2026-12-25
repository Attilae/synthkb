"use client";

import { useState, useTransition, type FormEvent } from "react";
import { buttonClass, errorClass, inputClass, linkClass, outlineButtonClass } from "@/components/styles";
import { useDraft } from "@/lib/draft-store";
import { fromDraft, type SpecsDetail, type SpecsDraft, specFields, toDraft } from "@/lib/specs";
import { PdfFrame } from "../pdf-frame";
import { reviewSpecs, type SpecsAction } from "./actions";

const small = `${inputClass} px-2.5`;

export function SpecsEditor({
  detail,
  title,
  facts,
}: {
  detail: SpecsDetail;
  title: string;
  facts: string;
}) {
  const { document, state, reviewed, other_manual_in_use } = detail;
  const [original] = useState(() => toDraft(detail.specs));
  const [unsaved, keepUnsaved] = useDraft<SpecsDraft>(
    `specs ${document.id}`,
    JSON.stringify([state, reviewed, original]),
  );
  const draft = unsaved ?? original;
  // Typing here is no surprise. Finding changes from earlier is.
  const [startedHere, setStartedHere] = useState(false);
  const restored = unsaved !== undefined && !startedHere;
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const file = `/api/documents/${document.id}/file`;

  function setDraft(next: SpecsDraft) {
    if (!unsaved) setStartedHere(true);
    keepUnsaved(JSON.stringify(next) === JSON.stringify(original) ? undefined : next);
  }

  function run(action: SpecsAction) {
    setError(undefined);
    startTransition(async () => {
      const result = await reviewSpecs(document.id, action);
      if (result?.error) setError(result.error);
    });
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const result = fromDraft(draft);
    if ("error" in result) setError(result.error);
    else run({ type: "confirm", specs: result.specs });
  }

  function setField(key: keyof typeof draft.fields, change: { value?: string; page?: string }) {
    const fields = { ...draft.fields, [key]: { ...draft.fields[key], ...change } };
    setDraft({ ...draft, fields });
  }

  function setRange(id: number, change: Partial<(typeof draft.ranges)[number]>) {
    const ranges = draft.ranges.map((range) => (range.id === id ? { ...range, ...change } : range));
    setDraft({ ...draft, ranges });
  }

  /** A page number with a button that opens it in the viewer. */
  function pageInput(name: string, value: string, change: (page: string) => void) {
    const isPage = /^[1-9]\d*$/.test(value);
    return (
      <span className="flex items-center gap-1">
        <input
          aria-label={`Page for ${name}`}
          inputMode="numeric"
          value={value}
          onChange={(event) => change(event.target.value)}
          className={`${small} max-w-16 min-w-16`}
        />
        <button
          type="button"
          aria-label={`Show the page for ${name}`}
          disabled={!isPage}
          onClick={() => setPage(Number(value))}
          className={`${linkClass} min-h-11 px-1.5 disabled:invisible max-lg:hidden`}
        >
          Show
        </button>
        {/* Phones have no viewer beside the form. */}
        <a
          href={isPage ? `${file}#page=${value}` : undefined}
          target="_blank"
          aria-label={`Open the page for ${name}`}
          className={`${linkClass} inline-flex min-h-11 items-center px-1.5 lg:hidden ${isPage ? "" : "invisible"}`}
        >
          Open
        </a>
      </span>
    );
  }

  return (
    <div className="grid min-w-0 xl:grid-cols-[minmax(0,1fr)_480px]">
      <section aria-label="Manual" className="flex flex-col gap-2 bg-desk p-4">
        <PdfFrame
          // PDF viewers ignore a changed page in the address, so load it again.
          key={page}
          src={`${file}#page=${page}`}
          title={`PDF: ${title}`}
          className="h-[75vh] xl:sticky xl:top-4"
        />
        <a href={file} target="_blank" className={`${outlineButtonClass} self-start lg:hidden`}>
          Open the PDF in a new tab
        </a>
      </section>
      <form onSubmit={save} aria-label="Specs" className="flex min-w-0 flex-col gap-6 p-6">
        <div className="flex flex-col gap-2">
          <h2 className="heading text-2xl wrap-anywhere">{title}</h2>
          <p>{facts}</p>
          {restored && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md bg-panel px-3.5 py-2">
              <p role="status">These are your unsaved changes from earlier.</p>
              <button
                type="button"
                onClick={() => keepUnsaved(undefined)}
                className="min-h-11 font-semibold underline underline-offset-4"
              >
                Discard changes
              </button>
            </div>
          )}
          {state === "ready" && !reviewed && (
            <p>
              A model read these from the manual. Compare each one with its page before you publish
              them, and leave a field empty if the manual doesn&apos;t state it.
            </p>
          )}
          {reviewed && <p>These specs were already checked. Saving updates the item page.</p>}
          {state === "extracting" && (
            <p className="rounded-md bg-action-pale p-3.5">
              The specs are being read. Reload the page in a moment, or fill them in yourself.
            </p>
          )}
          {(state === "failed" || state === "not_started") && (
            <p className="rounded-md bg-danger-pale p-3.5">
              {state === "failed" ? "The specs could not be read. " : "Nobody has read the specs yet. "}
              Try again, or fill them in yourself.
            </p>
          )}
          {other_manual_in_use && (
            <p className="rounded-md bg-action-pale p-3.5">
              This item already has checked specs from another manual. Publishing these replaces
              them.
            </p>
          )}
        </div>

        <table className="w-full text-left">
          <thead>
            <tr className="border-b-2 text-label *:pb-2 *:font-semibold">
              <th scope="col">Spec</th>
              <th scope="col">Value</th>
              <th scope="col">Page</th>
            </tr>
          </thead>
          <tbody>
            {specFields.map(({ key, label, unit }) => (
              <tr key={key} className="border-b border-line *:py-2 *:pr-2">
                <th scope="row" className="text-label font-normal">
                  {label}
                  {unit && <span className="text-muted"> ({unit})</span>}
                </th>
                <td className="w-2/5">
                  <input
                    aria-label={label}
                    inputMode={key === "midi" ? undefined : "decimal"}
                    maxLength={200}
                    value={draft.fields[key].value}
                    onChange={(event) => setField(key, { value: event.target.value })}
                    className={small}
                  />
                </td>
                <td className="w-0">
                  {pageInput(label, draft.fields[key].page, (value) => setField(key, { page: value }))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="pb-2 text-lg font-bold">Voltage ranges</legend>
          {draft.ranges.map((range, index) => {
            const name = range.name || `range ${index + 1}`;
            return (
              <div key={range.id} className="flex flex-col gap-1.5 border-b border-line pb-3">
                <div className="flex items-center gap-2">
                  <input
                    aria-label={`Name of range ${index + 1}`}
                    maxLength={200}
                    value={range.name}
                    onChange={(event) => setRange(range.id, { name: event.target.value })}
                    className={small}
                  />
                  <button
                    type="button"
                    aria-label={`Remove ${name}`}
                    onClick={() =>
                      setDraft({ ...draft, ranges: draft.ranges.filter(({ id }) => id !== range.id) })
                    }
                    className="min-h-11 px-1.5 text-danger underline underline-offset-4"
                  >
                    Remove
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <input
                    aria-label={`Lowest voltage of ${name}`}
                    value={range.min_v}
                    onChange={(event) => setRange(range.id, { min_v: event.target.value })}
                    className={`${small} max-w-18`}
                  />
                  to
                  <input
                    aria-label={`Highest voltage of ${name}`}
                    value={range.max_v}
                    onChange={(event) => setRange(range.id, { max_v: event.target.value })}
                    className={`${small} max-w-18`}
                  />
                  V
                  <span className="flex items-center gap-2">
                    page
                    {pageInput(name, range.page, (value) => setRange(range.id, { page: value }))}
                  </span>
                </div>
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => {
              const id = Math.max(-1, ...draft.ranges.map((range) => range.id)) + 1;
              const range = { id, name: "", min_v: "", max_v: "", page: "" };
              setDraft({ ...draft, ranges: [...draft.ranges, range] });
            }}
            className={`${outlineButtonClass} self-start`}
          >
            Add a range
          </button>
        </fieldset>

        {error && (
          <p role="alert" className={errorClass}>
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <button type="submit" disabled={pending} className={`${buttonClass} grow`}>
            {pending ? "Working…" : reviewed ? "Save changes" : "Publish specs"}
          </button>
          {!reviewed && other_manual_in_use && (
            <button
              type="button"
              disabled={pending}
              onClick={() => run({ type: "skip" })}
              className={`${outlineButtonClass} grow`}
            >
              Keep the current specs
            </button>
          )}
          {(state === "failed" || state === "not_started") && (
            <button
              type="button"
              disabled={pending}
              onClick={() => run({ type: "extract" })}
              className={`${outlineButtonClass} grow`}
            >
              Read them again
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
