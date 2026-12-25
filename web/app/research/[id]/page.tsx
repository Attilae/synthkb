import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Evidence } from "@/app/answers/[id]/evidence";
import { linkClass } from "@/components/styles";
import { errorCode, tryAiFetch } from "@/lib/ai-service";
import { sourcePage } from "@/lib/catalog";
import { checkLabel, checkRows, type CheckRow, type Run, stepText } from "@/lib/research";
import { requireUser } from "@/lib/session";
import { itemTitle } from "@/lib/uploads";
import { Approvals } from "./approvals";
import { GoOn } from "./go-on";
import { Live } from "./live";

export const metadata: Metadata = { title: "Research | Synth KB" };

const area = "mx-auto w-full max-w-[1400px] px-6";

export default function Page({ params }: PageProps<"/research/[id]">) {
  return (
    <main className="flex grow flex-col">
      <Suspense fallback={<div className="min-h-33 bg-panel" />}>
        <RunView params={params} />
      </Suspense>
    </main>
  );
}

async function RunView({ params }: Pick<PageProps<"/research/[id]">, "params">) {
  const { id } = await params;
  if (!/^\d{1,15}$/.test(id)) notFound();
  const user = await requireUser(`/research/${id}`);
  const response = await tryAiFetch(user, `/research/${id}`);
  if (response?.status === 404 && (await errorCode(response)) === "run_not_found") notFound();
  const run: Run | null = response?.ok ? await response.json() : null;
  if (!run) {
    return (
      <p role="alert" className={`${area} py-10`}>
        This is unavailable right now. Try again in a moment.
      </p>
    );
  }
  return (
    <>
      <div className="bg-panel">
        <div className={`${area} py-6`}>
          <Link href="/research" className="font-semibold underline underline-offset-4 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            All research
          </Link>
          <p className="mt-2 max-w-[60ch] text-xl font-bold wrap-anywhere">{run.question}</p>
        </div>
      </div>
      <Outcome run={run} />
      {run.log.length > 0 && (
        <section aria-labelledby="steps" className="mt-auto bg-surface">
          <div className={`${area} py-8`}>
            <h2 id="steps" className="heading text-2xl">
              What the agent did
            </h2>
            <ol className="mt-4 max-w-[75ch] list-decimal space-y-1.5 pl-7">
              {run.log.map((step, index) => (
                <li key={index} className="wrap-anywhere">
                  {stepText(step)}
                </li>
              ))}
            </ol>
          </div>
        </section>
      )}
    </>
  );
}

/** The page of a manual at its maker, if we know one. */
function linkTo(run: Run, documentId: number | null, page: number): string | undefined {
  const manual = run.documents.find(({ id }) => id === documentId);
  return sourcePage(manual?.source_url, page);
}

const messages = {
  not_found: {
    title: "The manuals don't say",
    text: "The agent searched the manuals we have and found nothing that answers this. That doesn't mean the answer is no.",
  },
  failed: {
    title: "This question has no answer",
    text: "The agent did not find an answer that we can back up with the manuals. Try asking about one thing at a time.",
  },
  expired: {
    title: "This waited too long",
    text: "Nobody went on with it for a week, so we deleted its steps. Ask your question again.",
  },
  withdrawn: {
    title: "This is no longer available",
    text: "It used a manual that has since been withdrawn. Ask again to use the manuals we have now.",
  },
};

function Outcome({ run }: { run: Run }) {
  if (run.status === "answered" && !run.report) {
    const manuals = new Map(run.documents.map((document) => [document.id, document]));
    return (
      <Evidence
        title={run.title!}
        points={run.points.map(({ text, citations }) => ({
          text,
          quotes: citations.map(({ document_id, ...citation }) => ({
            ...citation,
            item: itemTitle(manuals.get(document_id)!.item),
            href: linkTo(run, document_id, citation.page),
          })),
        }))}
      />
    );
  }
  return (
    <div className={`${area} py-10`}>
      {/* One element for every state, so that a screen reader says when it changes. */}
      <div role="status">
        <State run={run} />
      </div>
      {run.status === "running" && <Live />}
      {run.status === "waiting" && (
        <Approvals
          runId={run.id}
          // Another round of values is another form.
          key={run.pending[0]?.call_id}
          proposals={run.pending.map((proposal) => ({
            ...proposal,
            href: linkTo(run, proposal.document_id, proposal.page),
          }))}
        />
      )}
      {run.status === "paused" && run.can_continue && <GoOn runId={run.id} />}
      {run.status === "answered" && <Report run={run} />}
    </div>
  );
}

function State({ run }: { run: Run }) {
  const { title, text } = stateText(run);
  return (
    <>
      <h1 className="heading text-4xl wrap-break-word sm:text-5xl">{title}</h1>
      {text && <p className="mt-5 max-w-[60ch] text-lg">{text}</p>}
    </>
  );
}

function stateText(run: Run): { title: string; text?: string } {
  switch (run.status) {
    case "running":
      return {
        title: "Reading the manuals",
        text: "This can take a minute. You can leave this page and come back.",
      };
    case "waiting":
      return {
        title: run.pending.length === 1 ? "May this value be used?" : "May these values be used?",
        text: "The agent read this in the manuals, and no admin has checked it. Compare each value with its quote, and correct it if it is wrong. Your choice only counts for this question.",
      };
    case "paused":
      return {
        title: "This stopped partway",
        text: run.can_continue
          ? "Everything up to here is saved, so it can go on from where it stopped."
          : "It has stopped too often to go on. Ask your question again.",
      };
    case "answered":
      return { title: run.title! };
    default:
      return messages[run.status];
  }
}

function Report({ run }: { run: Run }) {
  const { report, decided } = run;
  const rows = report!.width_hp.rows;
  return (
    <>
      <div className="mt-8 grid gap-x-16 gap-y-9 lg:grid-cols-2">
        {checkRows(report!, decided).map((row) => (
          <CheckTable key={row.name} run={run} row={row} />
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

const tones = {
  fits: "bg-foreground text-background",
  does_not_fit: "bg-danger-pale text-danger-dark",
  unknown: "bg-panel",
  not_checked: "bg-surface",
};

function CheckTable({ run, row: { name, unit, check, modules } }: { run: Run; row: CheckRow }) {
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
          const href = cited ? linkTo(run, documentId, cited.page) : undefined;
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
