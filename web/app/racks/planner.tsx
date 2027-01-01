"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { RackReport, tones } from "@/components/rack-report";
import {
  buttonClass,
  errorClass,
  fieldClass,
  inputClass,
  linkClass,
  outlineButtonClass,
} from "@/components/styles";
import { type CatalogItem, filterItems } from "@/lib/catalog";
import { useDraft } from "@/lib/draft-store";
import { functionNames } from "@/lib/functions";
import { signInPath } from "@/lib/next-path";
import {
  addModule,
  fromDraft,
  MAX_COPIES,
  MAX_ROWS,
  type Rack,
  type RackCheck,
  type RackDraft,
  supplies,
  toDraft,
} from "@/lib/racks";
import { checkLabel, checkRows } from "@/lib/research";
import { remember } from "@/lib/return-to";
import { itemTitle } from "@/lib/uploads";
import { saveRack } from "./actions";
import { RackRows } from "./rack-rows";

const SHOWN = 6;

/** Plan a new rack, or change a saved one. Changes stay in the tab until they are saved. */
export function Planner({
  catalog,
  rack,
  signedIn,
}: {
  /** Null while the AI service is down. */
  catalog: CatalogItem[] | null;
  rack?: Rack;
  signedIn: boolean;
}) {
  const saved = toDraft(rack);
  const [changed, setDraft] = useDraft<RackDraft>(
    `rack ${rack?.id ?? "new"}`,
    JSON.stringify(saved),
  );
  const draft = changed ?? saved;
  const change = (part: Partial<RackDraft>) => setDraft({ ...draft, ...part });
  const contents = fromDraft(draft);
  const invalid = "error" in contents ? contents.error : undefined;
  const { check, failed } = useCheck(
    invalid === undefined && draft.modules.length > 0 ? JSON.stringify(contents) : null,
    rack?.check,
  );

  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [error, setError] = useState("");

  function save() {
    if ("error" in contents) return;
    startSaving(async () => {
      const result = await saveRack(rack?.id ?? null, { name: draft.name, ...contents });
      if ("error" in result) return setError(result.error);
      setError("");
      setDraft(undefined);
      if (!rack) router.push(`/racks/${result.id}`);
    });
  }

  if (!catalog) {
    return (
      <p role="alert" className="py-9">
        The modules are unavailable right now. Try again in a moment.
      </p>
    );
  }
  const byId = new Map(catalog.map((item) => [item.id, item]));
  const rows = check?.report.width_hp.rows;
  const widths = "error" in contents ? null : contents.rack.row_hp;

  return (
    <>
      <div className="mt-7 grid items-start gap-x-16 gap-y-10 lg:grid-cols-2">
        <section aria-labelledby="modules">
          <h2 id="modules" className="heading text-2xl">
            Modules
          </h2>
          <Picker
            catalog={catalog}
            onAdd={(id) => change({ modules: addModule(draft.modules, id) })}
          />
          <h3 className="mt-7 border-b-2 pb-2 font-bold">In this rack</h3>
          {draft.modules.length === 0 && (
            <p className="py-3 text-muted">Nothing yet. Add your first module above.</p>
          )}
          <ul>
            {draft.modules.map(({ item_id, quantity }) => {
              const item = byId.get(item_id);
              const name = item ? itemTitle(item) : `Item ${item_id}, no longer available`;
              const set = (next: number) =>
                change({
                  modules: draft.modules.flatMap((pick) =>
                    pick.item_id !== item_id ? [pick] : next > 0 ? [{ item_id, quantity: next }] : [],
                  ),
                });
              return (
                <li
                  key={item_id}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line py-2.5"
                >
                  <span className="min-w-0 grow basis-48 wrap-anywhere">
                    {item ? (
                      <Link href={`/items/${item_id}`} className="font-semibold hover:underline">
                        {name}
                      </Link>
                    ) : (
                      name
                    )}
                    {item && (
                      <span className="block text-label text-muted">
                        {item.hp === null ? "Width not checked yet" : `${item.hp} HP`}
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-1">
                    <Step label={`One ${name} less`} onClick={() => set(quantity - 1)}>
                      −
                    </Step>
                    <span aria-label={`${quantity} in the rack`} className="min-w-8 text-center font-bold">
                      {quantity}
                    </span>
                    <Step
                      label={`One more ${name}`}
                      disabled={quantity >= MAX_COPIES}
                      onClick={() => set(quantity + 1)}
                    >
                      +
                    </Step>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        <div>
          <CaseFields draft={draft} change={change} />
          <p role="alert" className={`mt-5 empty:hidden ${errorClass}`}>
            {invalid}
          </p>
          <section aria-labelledby="result" className="mt-8">
            <h2 id="result" className="heading text-2xl">
              Does it fit?
            </h2>
            <div role="status">
              {failed && <p className="mt-3">This can&apos;t be checked right now. Try again in a moment.</p>}
              {!failed && !check && (
                <p className="mt-3 text-muted">Add a module to see the totals.</p>
              )}
              {!failed && check && <Totals check={check} />}
            </div>
          </section>
          <div className="mt-8 rounded-md bg-surface p-5 sm:p-6">
            {signedIn ? (
              <div className="flex flex-wrap items-end gap-4">
                <label className={`${fieldClass} grow basis-56`}>
                  Name of the rack
                  <input
                    value={draft.name}
                    onChange={(event) => change({ name: event.target.value })}
                    maxLength={100}
                    autoComplete="off"
                    className={inputClass}
                  />
                </label>
                <button
                  type="button"
                  onClick={save}
                  disabled={saving || !!invalid || draft.modules.length === 0 || (!!rack && !changed)}
                  className={buttonClass}
                >
                  {saving ? "Saving…" : rack ? "Save changes" : "Save rack"}
                </button>
              </div>
            ) : (
              <p>
                <Link
                  href={signInPath("/racks/new")}
                  onClick={() => remember("/racks/new")}
                  className="font-semibold underline underline-offset-4"
                >
                  Sign in
                </Link>{" "}
                to save this rack, ask about its manuals and get ideas for patches. What you
                planned stays in this tab.
              </p>
            )}
            <p role="alert" className={`mt-4 empty:hidden ${errorClass}`}>
              {!saving && error}
            </p>
          </div>
        </div>
      </div>

      {check && rows && widths && <RackRows rows={rows} widths={widths} catalog={catalog} />}
      {check && (
        <details className="mt-8 border-t-2 pt-4">
          <summary className="min-h-11 cursor-pointer content-center font-semibold">
            Every value and its page
          </summary>
          <RackReport report={check.report} manuals={check.manuals} everything />
        </details>
      )}
    </>
  );
}

/** The sums for this rack, a moment after it stops changing. `body` is null without one. */
function useCheck(body: string | null, first?: RackCheck) {
  const [state, setState] = useState<{ check?: RackCheck; failed?: boolean }>({ check: first });
  useEffect(() => {
    if (body === null) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/racks/check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(String(response.status));
        const check: RackCheck = await response.json();
        if (!controller.signal.aborted) setState({ check });
      } catch {
        // Old totals next to new modules would be wrong.
        if (!controller.signal.aborted) setState({ failed: true });
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [body]);
  return body === null ? {} : state;
}

function Step({
  label,
  children,
  ...props
}: { label: string } & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-label={label}
      className="size-11 rounded-md border-[1.5px] border-control text-lg font-bold disabled:opacity-60"
      {...props}
    >
      {children}
    </button>
  );
}

function Picker({ catalog, onAdd }: { catalog: CatalogItem[]; onAdd: (id: number) => void }) {
  const [q, setQ] = useState("");
  // Some synths are made to go into a rack too. Their width says so.
  const mountable = catalog.filter(({ kind, hp }) => kind === "module" || hp !== null);
  const found = filterItems(mountable, { q, kind: "", maker: "", functions: [] });
  return (
    <>
      <label className={`mt-3 ${fieldClass}`}>
        Find a module
        <input
          type="search"
          value={q}
          onChange={(event) => setQ(event.target.value)}
          autoComplete="off"
          placeholder="Name or maker"
          className={inputClass}
        />
      </label>
      <ul className="mt-2">
        {found.slice(0, SHOWN).map((item) => (
          <li
            key={item.id}
            className="flex items-center justify-between gap-4 border-b border-line py-2"
          >
            <span className="min-w-0 wrap-anywhere">
              {itemTitle(item)}
              <span className="block text-label text-muted">
                {[...functionNames(item.functions), item.hp !== null && `${item.hp} HP`]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            </span>
            <button
              type="button"
              aria-label={`Add ${itemTitle(item)}`}
              onClick={() => onAdd(item.id)}
              className="min-h-11 shrink-0 rounded-md border-2 border-foreground px-4 font-semibold"
            >
              Add
            </button>
          </li>
        ))}
      </ul>
      <p role="status" className="mt-2 text-label text-muted">
        {found.length > SHOWN && `${found.length - SHOWN} more. Type a name to find them.`}
        {found.length === 0 && (
          <>
            We have no manual for that.{" "}
            <Link href="/requests" className={linkClass}>
              Request it
            </Link>
          </>
        )}
      </p>
    </>
  );
}

function CaseFields({
  draft: { rows, supply },
  change,
}: {
  draft: RackDraft;
  change: (part: Partial<RackDraft>) => void;
}) {
  return (
    <section aria-labelledby="case">
      <h2 id="case" className="heading text-2xl">
        Case and power
      </h2>
      <p className="mt-2 text-muted">Leave out what you don&apos;t know.</p>
      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
        {rows.map((row, index) => (
          <label key={index} className={fieldClass}>
            {rows.length > 1 ? `Row ${index + 1} in HP` : "Width in HP"}
            <input
              inputMode="numeric"
              value={row}
              placeholder="84"
              autoComplete="off"
              onChange={(event) =>
                change({ rows: rows.map((old, at) => (at === index ? event.target.value : old)) })
              }
              className={inputClass}
            />
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        {rows.length < MAX_ROWS && (
          <button
            type="button"
            // Most cases have rows of the same width.
            onClick={() => change({ rows: [...rows, rows.at(-1)!] })}
            className={outlineButtonClass}
          >
            Add a row
          </button>
        )}
        {rows.length > 1 && (
          <button
            type="button"
            onClick={() => change({ rows: rows.slice(0, -1) })}
            className={outlineButtonClass}
          >
            Remove the last row
          </button>
        )}
      </div>
      <fieldset className="mt-5">
        <legend className="font-semibold">What the power supply gives, in mA</legend>
        <div className="mt-2 grid grid-cols-3 gap-4">
          {supplies.map(([key, label]) => (
            <label key={key} className={fieldClass}>
              {label}
              <input
                inputMode="decimal"
                value={supply[key]}
                autoComplete="off"
                onChange={(event) => change({ supply: { ...supply, [key]: event.target.value } })}
                className={inputClass}
              />
            </label>
          ))}
        </div>
      </fieldset>
    </section>
  );
}

function Totals({ check: { report } }: { check: RackCheck }) {
  return (
    <ul className="mt-3 border-t-2">
      {checkRows(report, [], true).map(({ name, unit, check }) => (
        <li key={name} className="border-b border-line py-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <span>{name}</span>
            <span className="ml-auto text-lg font-bold">
              {check.not_stated.length === report.modules.length ? (
                "Not known"
              ) : (
                <>
                  {check.not_stated.length > 0 && "At least "}
                  {check.used} {check.available !== null && `of ${check.available} `}
                  {unit}
                </>
              )}
            </span>
            <span
              className={`min-w-28 rounded px-2.5 py-0.5 text-center text-label font-semibold ${tones[check.status]}`}
            >
              {checkLabel(check)}
            </span>
          </div>
          {check.not_stated.length > 0 && (
            <p className="mt-1 text-label text-muted">
              No checked value for {check.not_stated.join(", ")}.
            </p>
          )}
          {check.status === "unknown" && check.not_stated.length === 0 && (
            <p className="mt-1 text-label text-muted">
              The widths add up, but we found no way to divide the modules over the rows.
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
