import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { cardGridClass, ItemCard } from "@/components/item-card";
import { linkClass, tapLinkClass } from "@/components/styles";
import { aiGet } from "@/lib/ai-service";
import { type CatalogItem, pickItems } from "@/lib/catalog";
import { signInPath } from "@/lib/next-path";
import { type RequestBoard, requestTitle } from "@/lib/requests";
import { getCurrentUser } from "@/lib/session";
import { shareImage } from "@/lib/share-picture";
import { siteUrl } from "@/lib/site-url";
import { RequestForm } from "./request-form";
import { VoteButton } from "./vote-button";

export async function generateMetadata(): Promise<Metadata> {
  // The address of the site is only known when the server runs.
  await connection();
  const title = "Requested manuals | Synth KB";
  const description =
    "Synth and Eurorack manuals people are looking for. Vote for one, or ask for another.";
  return {
    title,
    description,
    openGraph: {
      siteName: "Synth KB",
      type: "website",
      title,
      description,
      url: siteUrl("/requests"),
      images: shareImage("/picture", "Synth KB: ask the manual"),
    },
  };
}

const PAGE = 50;

export default function RequestsPage({ searchParams }: PageProps<"/requests">) {
  return (
    <main className="flex grow flex-col">
      <div className="bg-panel">
        <div className="mx-auto w-full max-w-[1400px] px-6 py-9">
          <h1 className="heading text-4xl sm:text-5xl">Requested manuals</h1>
          <p className="mt-3 mb-6 max-w-[60ch] text-lg">
            Vote for the ones you want. When a manual is published, we email everyone who voted and
            move its request to the end of this page with a link.
          </p>
          <Suspense fallback={<div className="min-h-20" />}>
            <Ask />
          </Suspense>
        </div>
      </div>
      <Suspense fallback={<p className="px-6 py-8">Loading…</p>}>
        <Board searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Ask() {
  if (await getCurrentUser()) return <RequestForm />;
  return (
    <p>
      <Link href={signInPath("/requests")} className="font-semibold underline underline-offset-4">
        Sign in
      </Link>{" "}
      to request a manual or vote.
    </p>
  );
}

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

async function Board({ searchParams }: Pick<PageProps<"/requests">, "searchParams">) {
  const [user, params] = await Promise.all([getCurrentUser(), searchParams]);
  const page =
    typeof params.page === "string" && /^[1-9]\d{0,2}$/.test(params.page) ? Number(params.page) : 1;
  const offset = (page - 1) * PAGE;
  const board = await aiGet<RequestBoard>(user, `/requests?limit=${PAGE}&offset=${offset}`);
  if (!board) {
    return (
      <p role="alert" className="mx-auto w-full max-w-[1400px] px-6 py-8">
        The list is unavailable right now. Try again in a moment.
      </p>
    );
  }
  const { active, total, closed } = board;
  // Admins get every declined request, for the review page.
  const published = closed.filter(({ status }) => status === "fulfilled");
  const declined = closed.filter(({ status, voted }) => status === "declined" && voted);
  const items = published.length
    ? pickItems(await aiGet<CatalogItem[]>(null, "/catalog"), published.map(({ item_id }) => item_id!))
    : [];
  const votedFor = new Set(published.filter(({ voted }) => voted).map(({ item_id }) => item_id));
  return (
    <>
      <section aria-label="Requests" className="mx-auto w-full max-w-[1400px] px-6 py-6">
        {active.length === 0 && <p className="py-3">Nothing is waiting right now.</p>}
        <ul>
          {active.map((request) => (
            <li
              key={request.id}
              className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line py-4"
            >
              <VoteButton request={request} signedIn={user !== null} />
              <div className="min-w-0 flex-1 basis-40">
                <h2 className="text-xl font-bold wrap-anywhere">{requestTitle(request)}</h2>
                <p className="text-muted">
                  {request.status === "accepted"
                    ? "Accepted. We're looking for a copy we may use."
                    : `Requested ${day.format(new Date(request.created_at))}`}
                </p>
              </div>
              <Link href="/upload" className={`${linkClass} inline-flex min-h-11 items-center`}>
                I have this manual
              </Link>
            </li>
          ))}
        </ul>
        {(page > 1 || offset + active.length < total) && (
          <nav aria-label="Pages" className="flex gap-6 pt-4">
            {page > 1 && (
              <Link href={`/requests?page=${page - 1}`} className={tapLinkClass}>
                Previous
              </Link>
            )}
            {offset + active.length < total && (
              <Link href={`/requests?page=${page + 1}`} className={tapLinkClass}>
                Next
              </Link>
            )}
          </nav>
        )}
      </section>
      {items.length + declined.length > 0 && (
        <section aria-labelledby="closed" className="mt-auto bg-surface">
          <div className="mx-auto w-full max-w-[1400px] px-6 py-8">
            <h2 id="closed" className="heading text-2xl">
              Recently answered
            </h2>
            {items.length > 0 && (
              <ul className={`mt-4 ${cardGridClass}`}>
                {items.map((item) => (
                  <li key={item.id}>
                    <ItemCard item={item} note={votedFor.has(item.id) && "You voted for it."} />
                  </li>
                ))}
              </ul>
            )}
            {declined.length > 0 && (
              <ul className="mt-5 grid gap-x-10 sm:grid-cols-2 lg:grid-cols-3">
                {declined.map((request) => (
                  <li key={request.id} className="border-t border-line py-3 wrap-anywhere">
                    <h3 className="text-lg font-bold">{requestTitle(request)}</h3>
                    <p>Declined: {request.reason}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </>
  );
}
