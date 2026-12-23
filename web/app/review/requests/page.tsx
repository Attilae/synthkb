import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { aiGet } from "@/lib/ai-service";
import type { CatalogItem } from "@/lib/catalog";
import {
  type ManualRequest,
  type RequestBoard,
  requestTitle,
  voteCount,
} from "@/lib/requests";
import { requireAdmin } from "@/lib/session";
import { ReviewBar } from "../review-bar";
import { Decisions } from "./decisions";

export const metadata: Metadata = { title: "Review requests | Synth KB" };

export default function ReviewRequestsPage({ searchParams }: PageProps<"/review/requests">) {
  return (
    <main className="flex grow flex-col">
      <Suspense fallback={<p className="px-6 py-8">Loading…</p>}>
        <Requests searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });
const states = { open: "Open", accepted: "Accepted", declined: "Declined", fulfilled: "Published" };

async function Requests({ searchParams }: Pick<PageProps<"/review/requests">, "searchParams">) {
  const user = await requireAdmin("/review/requests");
  const { id } = await searchParams;
  const [board, items] = await Promise.all([
    aiGet<RequestBoard>(user, "/requests?limit=100"),
    aiGet<CatalogItem[]>(null, "/catalog"),
  ]);
  if (!board || !items) {
    return (
      <p role="alert" className="px-6 py-8">
        The requests are unavailable. Check that the AI service is running.
      </p>
    );
  }
  // Undecided ones first; both groups stay ordered by votes.
  const { active } = board;
  const list = [
    ...active.filter(({ status }) => status === "open"),
    ...active.filter(({ status }) => status === "accepted"),
    ...board.closed.filter(({ status }) => status === "declined"),
  ];
  const current = list.find((request) => String(request.id) === id) ?? list.at(0);
  return (
    <>
      <ReviewBar user={user} current="requests" />
      <div className="mx-auto grid w-full max-w-[1400px] grow lg:grid-cols-[320px_minmax(0,1fr)]">
        <nav aria-label="Requests" className="border-line lg:border-r">
          {list.length === 0 && <p className="px-6 py-6">Nothing here.</p>}
          <ul>
            {list.map((request) => (
              <li key={request.id} className="border-b border-line">
                <Link
                  href={`/review/requests?id=${request.id}`}
                  aria-current={request === current ? "true" : undefined}
                  className="flex flex-col gap-0.5 px-6 py-4 text-label hover:bg-desk aria-[current=true]:bg-panel"
                >
                  <span className="text-[17px] font-bold wrap-anywhere">
                    {requestTitle(request)}
                  </span>
                  <span>
                    {states[request.status]}, {voteCount(request.votes)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {board.total > active.length && (
            <p className="px-6 py-4 text-muted">
              Showing the {active.length} with the most votes, of {board.total}.
            </p>
          )}
        </nav>
        {current && (
          <Selected
            key={current.id}
            request={current}
            others={active.filter((request) => request !== current)}
            items={items}
          />
        )}
      </div>
    </>
  );
}

function Selected(props: {
  request: ManualRequest;
  others: ManualRequest[];
  items: CatalogItem[];
}) {
  const { request } = props;
  return (
    <section aria-label="Decision" className="flex max-w-xl flex-col gap-5 p-6 lg:px-10">
      <div>
        <h2 className="heading text-3xl wrap-anywhere">{requestTitle(request)}</h2>
        <p className="mt-2">
          {states[request.status]}, {voteCount(request.votes)}, requested{" "}
          {day.format(new Date(request.created_at))}
        </p>
        {request.reason && <p className="mt-2 wrap-anywhere">Declined: {request.reason}</p>}
      </div>
      <Decisions {...props} />
    </section>
  );
}
