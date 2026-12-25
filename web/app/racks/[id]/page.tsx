import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AskBox } from "@/components/ask-box";
import { aiGet, errorCode, tryAiFetch } from "@/lib/ai-service";
import type { CatalogItem } from "@/lib/catalog";
import type { Rack, SuggestionSummary } from "@/lib/racks";
import { requireUser } from "@/lib/session";
import { Planner } from "../planner";
import { DeleteRack } from "./delete-rack";
import { SuggestForm } from "./suggest-form";

export const metadata: Metadata = { title: "Rack | Synth KB" };

const area = "mx-auto w-full max-w-[1400px] px-6";

export default function Page({ params }: PageProps<"/racks/[id]">) {
  return (
    <main className="flex grow flex-col">
      <Suspense fallback={<div className="min-h-dvh bg-panel" />}>
        <RackView params={params} />
      </Suspense>
    </main>
  );
}

async function RackView({ params }: Pick<PageProps<"/racks/[id]">, "params">) {
  const { id } = await params;
  if (!/^\d{1,15}$/.test(id)) notFound();
  const user = await requireUser(`/racks/${id}`);
  const [response, catalog, suggestions] = await Promise.all([
    tryAiFetch(user, `/racks/${id}`),
    aiGet<CatalogItem[]>(null, "/catalog"),
    aiGet<SuggestionSummary[]>(user, `/racks/${id}/patches`),
  ]);
  if (response?.status === 404 && (await errorCode(response)) === "rack_not_found") notFound();
  const rack: Rack | null = response?.ok ? await response.json() : null;
  if (!rack) {
    return (
      <p role="alert" className={`${area} py-10`}>
        This rack is unavailable right now. Try again in a moment.
      </p>
    );
  }
  return (
    <>
      <div className="bg-panel">
        <div className={`${area} pt-6 pb-4`}>
          <Link
            href="/racks"
            className="font-semibold underline underline-offset-4 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
          >
            All racks
          </Link>
          <h1 className="heading mt-2 mb-5 text-4xl wrap-anywhere sm:text-5xl">{rack.name}</h1>
          <AskBox
            label="Ask about the modules in this rack"
            path={`/racks/${rack.id}`}
            rackId={rack.id}
            placeholder="Which of these can work as an LFO?"
          />
        </div>
      </div>
      <section aria-labelledby="patches" className={`${area} pt-9`}>
        <h2 id="patches" className="heading text-3xl">
          Patch ideas
        </h2>
        <p className="mt-2 mb-5 max-w-[65ch]">
          An AI model reads the manuals of these modules and suggests how to patch them together. It
          uses the rack as you last saved it.
        </p>
        <SuggestForm rackId={rack.id} />
        <Suggestions rackId={rack.id} suggestions={suggestions} />
      </section>
      <div className={`${area} py-9`}>
        <Planner catalog={catalog} rack={rack} signedIn />
        <DeleteRack rackId={rack.id} />
      </div>
    </>
  );
}

const states = {
  pending: "Still working on it",
  ready: "",
  not_found: "The manuals did not say enough",
  failed: "",
  withdrawn: "No longer available",
};

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

function Suggestions({
  rackId,
  suggestions,
}: {
  rackId: number;
  suggestions: SuggestionSummary[] | null;
}) {
  if (!suggestions?.length) return null;
  return (
    <ul aria-label="Earlier suggestions" className="mt-7 border-t-2">
      {suggestions.map(({ id, goal, created_at, status, titles }) => (
        <li key={id} className="border-b border-line py-3.5">
          <Link
            href={`/racks/${rackId}/patches/${id}`}
            className="text-lg font-bold underline-offset-4 wrap-anywhere hover:underline pointer-coarse:inline-block pointer-coarse:py-2"
          >
            {titles.join(", ") || states[status]}
          </Link>
          <p className="text-label text-muted wrap-anywhere">
            {[goal && `For “${goal}”`, day.format(new Date(created_at))].filter(Boolean).join(", ")}
          </p>
        </li>
      ))}
    </ul>
  );
}
