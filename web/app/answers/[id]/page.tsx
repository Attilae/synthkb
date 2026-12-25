import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { AskBox } from "@/components/ask-box";
import { AskPlaceholder } from "@/components/ask-placeholder";
import { cardGridClass, ItemCard } from "@/components/item-card";
import { buttonClass, outlineButtonClass } from "@/components/styles";
import { aiGet } from "@/lib/ai-service";
import type { Answer } from "@/lib/answers";
import { fetchAnswer } from "@/lib/asker";
import { type CatalogItem, pickItems, sourcePage } from "@/lib/catalog";
import { signInPath } from "@/lib/next-path";
import { getCurrentUser } from "@/lib/session";
import { itemTitle } from "@/lib/uploads";
import { Evidence } from "./evidence";
import { Pending } from "./pending";

export const metadata: Metadata = { title: "Answer | Synth KB" };

const askArea = "mx-auto w-full max-w-[1400px] px-6 pt-5 pb-3";

export default function Page({ params }: PageProps<"/answers/[id]">) {
  return (
    <main className="flex grow flex-col">
      <Suspense
        fallback={
          <div className="bg-panel">
            <div className={askArea}>
              <AskPlaceholder label="Your question" />
            </div>
          </div>
        }
      >
        <AnswerView params={params} />
      </Suspense>
    </main>
  );
}

async function AnswerView({ params }: Pick<PageProps<"/answers/[id]">, "params">) {
  const { id } = await params;
  if (!/^\d{1,15}$/.test(id)) notFound();
  const path = `/answers/${id}` as const;
  const response = await fetchAnswer(path);
  if (response?.status === 404) {
    // It may belong to their account.
    if (!(await getCurrentUser())) redirect(signInPath(path));
    notFound();
  }
  const answer: Answer | null = response?.ok ? await response.json() : null;
  const about = answer?.status === "answered" ? answer.documents.map(({ item }) => item) : answer?.items;
  const items = about?.length
    ? pickItems(await aiGet<CatalogItem[]>(null, "/catalog"), about.map(({ id }) => id))
    : [];

  return (
    <>
      <div className="bg-panel">
        <div className={askArea}>
          <AskBox
            label="Your question"
            path={path}
            question={answer?.question}
            questionsLeft={answer?.questions_left}
          />
        </div>
      </div>
      {!answer ? (
        <p role="alert" className="mx-auto w-full max-w-[1400px] px-6 py-10">
          This answer is unavailable right now. Try again in a moment.
        </p>
      ) : answer.status === "answered" ? (
        <Answered answer={answer} items={items} />
      ) : (
        <Unanswered answer={answer} items={items} />
      )}
    </>
  );
}

function Answered({ answer, items }: { answer: Answer; items: CatalogItem[] }) {
  const manuals = new Map(answer.documents.map((document) => [document.id, document]));
  const points = answer.points.map(({ text, citations }) => ({
    text,
    quotes: citations.map(({ document_id, ...citation }) => {
      const manual = manuals.get(document_id)!;
      return {
        ...citation,
        item: itemTitle(manual.item),
        href: sourcePage(manual.source_url, citation.page),
      };
    }),
  }));
  return (
    <>
      <Evidence
        title={answer.title!}
        points={points}
        rating={{ answerId: answer.id, saved: answer.helpful }}
      />
      <section className="mt-auto bg-surface">
        <div className="mx-auto w-full max-w-[1400px] px-6 py-8">
          {items.length > 0 && (
            <>
              <h2 className="heading mb-4 text-2xl">More about</h2>
              <ItemCards items={items} />
            </>
          )}
          <p className="mt-6 text-label text-muted">
            Written by an AI model from the quoted passages. Check the page before you wire
            anything up. Pages are counted from the start of the PDF.
          </p>
        </div>
      </section>
    </>
  );
}

const unanswered = {
  not_found: {
    title: "The manuals don't say",
    text: "We searched the manuals we have and found nothing that answers this, so there's no answer we can back up.",
    note: "That doesn't mean the answer is no. It may be covered in a manual we don't have.",
  },
  withdrawn: {
    title: "This answer is no longer available",
    text: "It quoted a manual that has since been withdrawn.",
    note: "Ask again to search the manuals we have now.",
  },
  failed: {
    title: "This question has no answer",
    text: "Something went wrong while we were answering it.",
    note: "Ask again. This one doesn't count towards your daily limit.",
  },
  pending: { title: "Still reading the manuals", text: "", note: "" },
};

/** How long ago it was asked, in milliseconds. */
const ageOf = (answer: Answer) => Date.now() - new Date(answer.created_at).getTime();

function Unanswered({ answer, items }: { answer: Answer; items: CatalogItem[] }) {
  const { title, text, note } = unanswered[answer.status as keyof typeof unanswered];
  return (
    <div className="mx-auto grid w-full max-w-[1400px] items-start gap-x-16 gap-y-10 px-6 py-10 lg:grid-cols-2">
      <div>
        <h1 className="heading text-4xl sm:text-5xl">{title}</h1>
        {answer.status === "pending" ? (
          <Pending age={ageOf(answer)} />
        ) : (
          <>
            <p className="mt-6 max-w-[60ch] text-lg">{text}</p>
            <p className="mt-4 max-w-[60ch] text-lg">{note}</p>
          </>
        )}
      </div>
      <aside aria-labelledby="missing" className="rounded-md bg-surface p-7">
        <h2 id="missing" className="heading text-2xl">
          Is something missing?
        </h2>
        <p className="mt-3 mb-5">
          Ask for the manual that covers this, or upload it if you have it. An admin checks every
          upload before it can be searched.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link href="/requests" className={buttonClass}>
            Request a manual
          </Link>
          <Link href="/upload" className={outlineButtonClass}>
            Upload one
          </Link>
        </div>
      </aside>
      {items.length > 0 && (
        <section aria-labelledby="have" className="lg:col-span-2">
          <h2 id="have" className="heading mb-4 text-2xl">
            Or look through what we do have
          </h2>
          <ItemCards items={items} />
        </section>
      )}
    </div>
  );
}

function ItemCards({ items }: { items: CatalogItem[] }) {
  return (
    <ul className={cardGridClass}>
      {items.map((item) => (
        <li key={item.id}>
          <ItemCard item={item} />
        </li>
      ))}
    </ul>
  );
}
