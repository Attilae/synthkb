import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { AskBox } from "@/components/ask-box";
import { AskPlaceholder } from "@/components/ask-placeholder";
import { Faceplate } from "@/components/faceplate";
import { buttonClass, fieldClass, inputClass, outlineButtonClass, tapLinkClass } from "@/components/styles";
import { aiGet } from "@/lib/ai-service";
import { type CatalogItem, closeItems, filterItems } from "@/lib/catalog";
import { shareImage } from "@/lib/share-picture";
import { siteUrl } from "@/lib/site-url";
import { itemKinds, itemTitle } from "@/lib/uploads";

export async function generateMetadata(): Promise<Metadata> {
  // The address of the site is only known when the server runs.
  await connection();
  const title = "Synth KB: synth and Eurorack manuals";
  const description =
    "Ask about synths and Eurorack modules. Answers come only from the makers' manuals, with the page they are on.";
  const url = siteUrl("/");
  return {
    title,
    description,
    // Searches and filters are this page too.
    alternates: { canonical: url },
    openGraph: {
      siteName: "Synth KB",
      type: "website",
      title,
      description,
      url,
      images: shareImage("/picture", "Synth KB: ask the manual"),
    },
  };
}

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <main className="flex grow flex-col">
      <div className="bg-panel">
        <div className="mx-auto w-full max-w-[1400px] px-6 pt-10 pb-4">
          <h1 className="heading text-4xl sm:text-6xl">Ask the manual</h1>
          <p className="mt-3 mb-6 max-w-[60ch] text-lg">
            Answers come only from the makers&apos; manuals, with the page they are on.
          </p>
          <Suspense fallback={<AskPlaceholder label="Your question" />}>
            <AskBox
              label="Your question"
              path="/"
              placeholder="How do I use Maths as an LFO?"
            />
          </Suspense>
        </div>
      </div>
      {/* A screen tall, so the section below starts out of sight and does not jump. */}
      <Suspense fallback={<div className="min-h-dvh grow" />}>
        <Catalog searchParams={searchParams} />
      </Suspense>
      <section className="mt-auto bg-surface">
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-5 px-6 py-8">
          <div>
            <h2 className="heading text-2xl">Have a manual we don&apos;t?</h2>
            <p className="mt-2 max-w-[55ch]">
              Upload the PDF. An admin checks it before anyone can search it, and the file itself
              stays private.
            </p>
          </div>
          <Link href="/upload" className={outlineButtonClass}>
            Upload a manual
          </Link>
        </div>
      </section>
    </main>
  );
}

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

async function Catalog({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  const params = await searchParams;
  const filter = { q: one(params.q), kind: one(params.kind), maker: one(params.maker) };
  const items = await aiGet<CatalogItem[]>(null, "/catalog");
  const found = filterItems(items ?? [], filter);
  const makers = [...new Set(items?.map(({ maker }) => maker))];
  const close = found.length === 0 ? closeItems(items ?? [], filter.q) : [];
  const filtered = Boolean(filter.q || filter.kind || filter.maker);

  return (
    <>
      <div className="border-b border-line">
        <div className="mx-auto w-full max-w-[1400px] px-6 py-9">
          <h2 className="heading text-3xl">Find your synth or module</h2>
          <Form
            action="/"
            // Shows the values of the address again after going back or clearing.
            key={JSON.stringify(filter)}
            className="mt-5 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_1fr_1fr_auto]"
          >
            <label className={fieldClass}>
              Name or maker
              <input name="q" type="search" defaultValue={filter.q} className={inputClass} />
            </label>
            <label className={fieldClass}>
              Kind
              <select name="kind" defaultValue={filter.kind} className={inputClass}>
                <option value="">Any kind</option>
                {Object.entries(itemKinds).map(([kind, label]) => (
                  <option key={kind} value={kind}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className={fieldClass}>
              Maker
              <select name="maker" defaultValue={filter.maker} className={inputClass}>
                <option value="">Any maker</option>
                {makers.map((maker) => (
                  <option key={maker}>{maker}</option>
                ))}
              </select>
            </label>
            <button type="submit" className={buttonClass}>
              Find
            </button>
          </Form>
        </div>
      </div>
      <section aria-label="Items" className="mx-auto w-full max-w-[1400px] px-6 py-8">
        {!items ? (
          <p role="alert">The list is unavailable right now. Try again in a moment.</p>
        ) : (
          <>
            <p className="mb-4 flex flex-wrap gap-x-4 text-muted">
              {items.length === 0
                ? "No manuals are published yet."
                : found.length === 0
                  ? "Nothing matches. Try fewer words or another kind."
                  : `${found.length} ${found.length === 1 ? "item" : "items"}`}
              {filtered && (
                <Link href="/" className={tapLinkClass}>
                  Show all
                </Link>
              )}
              {found.length === 0 && (
                <Link href="/requests" className={tapLinkClass}>
                  Request a manual
                </Link>
              )}
            </p>
            {close.length > 0 && (
              <p className="mb-4 text-lg">
                Did you mean{" "}
                {close.map((item, index) => (
                  <span key={item.id}>
                    {index > 0 && " or "}
                    <Link href={`/items/${item.id}`} className={`${tapLinkClass} font-semibold`}>
                      {itemTitle(item)}
                    </Link>
                  </span>
                ))}
                ?
              </p>
            )}
            <ul className="grid gap-x-10 sm:grid-cols-2 lg:grid-cols-3">
              {found.map((item) => (
                <li key={item.id} className="border-t border-line">
                  <Link
                    href={`/items/${item.id}`}
                    className="group flex min-h-24 items-center justify-between gap-4 py-3"
                  >
                    <span className="min-w-0">
                      <span className="block text-label wrap-anywhere">{item.maker}</span>
                      <span className="block text-xl font-bold wrap-anywhere group-hover:underline">
                        {item.name}
                      </span>
                      <span className="block text-label text-muted">
                        {itemKinds[item.kind]}
                        {item.hp !== null && `, ${item.hp} HP`}
                      </span>
                    </span>
                    {item.kind === "module" && item.hp !== null && item.hp > 0 && (
                      <Faceplate hp={item.hp} className="h-18 max-w-1/2 shrink-0" />
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </>
  );
}
