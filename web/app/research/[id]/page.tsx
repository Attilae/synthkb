import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Evidence } from "@/app/answers/[id]/evidence";
import { RackReport } from "@/components/rack-report";
import { errorCode, tryAiFetch } from "@/lib/ai-service";
import { sourcePage } from "@/lib/catalog";
import { type Run, searchedWeb, stepText } from "@/lib/research";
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
  if (run.status === "answered" && run.web_points.length > 0) {
    return (
      <Evidence
        title={run.title!}
        note="This is from the web, because the manuals we have don't say. Nobody at Synth KB has checked these pages, so open them before you rely on it."
        points={run.web_points.map(({ text, citations }) => ({
          text,
          quotes: citations.map(({ url, title, quote }) => ({
            kind: "web",
            site: new URL(url).hostname.replace(/^www\./, ""),
            title,
            quote,
            href: url,
          })),
        }))}
      />
    );
  }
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
      {run.status === "answered" && (
        <RackReport
          report={run.report!}
          decided={run.decided}
          manuals={run.documents}
        />
      )}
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
      if (searchedWeb(run)) {
        return {
          title: "Searching the web",
          text: "The manuals don't say, so the agent looks further. This can take a few minutes. You can leave this page and come back.",
        };
      }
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
    case "not_found":
      if (searchedWeb(run)) {
        return {
          title: "Nothing we can back up",
          text: "The manuals we have don't say, and the agent found no web page that clearly does. That doesn't mean the answer is no.",
        };
      }
      return messages.not_found;
    default:
      return messages[run.status];
  }
}
