import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { type ReactNode, Suspense } from "react";
import { AskBox } from "@/components/ask-box";
import { Faceplate } from "@/components/faceplate";
import { ItemPicture } from "@/components/item-picture";
import { linkClass, outlineButtonClass, tapLinkClass } from "@/components/styles";
import { itemDescription, kindNames, sourcePage } from "@/lib/catalog";
import { functionNames } from "@/lib/functions";
import { getCurrentUser } from "@/lib/session";
import { shareImage } from "@/lib/share-picture";
import { siteUrl } from "@/lib/site-url";
import { type SpecField, specFields, type Specs, volts } from "@/lib/specs";
import { itemKinds, itemTitle, languageName } from "@/lib/uploads";
import { AliasForm } from "./alias-form";
import { FunctionForm } from "./function-form";
import { PictureForm } from "./picture-form";
import { getItem } from "./get-item";

export async function generateMetadata({ params }: PageProps<"/items/[id]">): Promise<Metadata> {
  const item = await getItem((await params).id);
  if (!item || item === "missing") return { title: "Synth KB" };
  const url = siteUrl(`/items/${item.id}`);
  const description = itemDescription(item);
  return {
    title: `${itemTitle(item)} specs and manual | Synth KB`,
    description,
    alternates: { canonical: url },
    // This replaces the values of the layout, so it repeats them.
    openGraph: {
      siteName: "Synth KB",
      type: "website",
      title: itemTitle(item),
      description,
      url,
      images: shareImage(`/items/${item.id}/picture`, itemTitle(item)),
    },
  };
}

export default function Page({ params }: PageProps<"/items/[id]">) {
  return (
    <main className="flex grow flex-col">
      <Suspense fallback={<div className="min-h-72 bg-panel" />}>
        <Details params={params} />
      </Suspense>
    </main>
  );
}

async function Details({ params }: Pick<PageProps<"/items/[id]">, "params">) {
  const [{ id }, user] = await Promise.all([params, getCurrentUser()]);
  const item = await getItem(id);
  if (item === "missing") notFound();
  if (!item) {
    return (
      <p role="alert" className="px-6 py-10">
        This page is unavailable right now. Try again in a moment.
      </p>
    );
  }
  const { specs, documents } = item;
  const admin = user?.role === "admin";
  const source = documents.find((document) => document.id === item.specs_document_id);

  function page(number: number): ReactNode {
    const href =
      sourcePage(source?.source_url, number) ??
      (admin && source ? `/api/documents/${source.id}/file#page=${number}` : undefined);
    if (!href) return `Page ${number}`;
    return (
      <a href={href} target="_blank" rel="noreferrer" className={tapLinkClass}>
        Page {number}
      </a>
    );
  }

  return (
    <>
      <div className="bg-panel">
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center gap-8 px-6 py-10">
          {/* The panel goes below when the longest word of the name needs its place. */}
          <div className="min-w-0 grow basis-[min-content]">
            <p className="text-lg font-semibold wrap-anywhere">{item.maker}</p>
            <h1 className="heading mt-1 text-5xl wrap-break-word sm:text-7xl">{item.name}</h1>
            {item.aliases.length > 0 && (
              <p className="mt-3 wrap-anywhere">Also called {item.aliases.join(", ")}</p>
            )}
            <p className="mt-5 max-w-[50ch] text-lg">
              {[kindNames[item.kind], ...functionNames(item.functions)].join(", ")}.{" "}
              {specs
                ? "An admin checked these specs against the manual."
                : "An admin has not checked its specs yet."}
            </p>
          </div>
          {item.picture && (
            <figure className="flex max-w-full shrink-0 flex-col gap-2">
              <div className="h-56 w-80 max-w-full rounded-md bg-background p-3 sm:h-72">
                <ItemPicture item={{ ...item, hp: null }} />
              </div>
              <figcaption className="text-label">From the {item.maker} manual</figcaption>
            </figure>
          )}
          {!item.picture && item.kind === "module" && specs?.hp && specs.hp.value > 0 && (
            <figure className="flex max-w-2/5 shrink-0 flex-col items-center gap-2">
              <Faceplate
                hp={specs.hp.value}
                align="xMidYMax"
                className="h-32 max-w-full sm:h-64"
              />
              <figcaption className="font-semibold">{specs.hp.value}&nbsp;HP wide</figcaption>
            </figure>
          )}
        </div>
      </div>
      <div className="border-b border-line">
        <div className="mx-auto w-full max-w-[1400px] px-6 pt-8 pb-4">
          <AskBox label={`Ask about ${item.name}`} path={`/items/${item.id}`} itemId={item.id} />
        </div>
      </div>
      {specs && (
        <div className="mx-auto w-full max-w-[1400px] px-6 py-10">
          <div className="grid items-start gap-x-14 gap-y-10 lg:grid-cols-2">
            <SpecTable title={item.kind === "module" ? "Fits and power" : "Specs"} first="Spec">
              {shownFields(item.kind, specs).map(({ key, label, unit }) => {
                const cited = specs[key];
                return (
                  <Row key={key} name={label} source={cited ? page(cited.page) : "Not in the manual"}>
                    {/* A non-breaking space keeps the unit with its number. */}
                    {cited ? [cited.value, unit].filter(Boolean).join("\u00a0") : "–"}
                  </Row>
                );
              })}
            </SpecTable>
            {specs.cv_ranges && (
              <SpecTable title="Voltage ranges" first="Signal">
                {specs.cv_ranges.map((range, index) => (
                  <Row key={index} name={range.name} source={page(range.page)}>
                    {volts(range)}
                  </Row>
                ))}
              </SpecTable>
            )}
          </div>
          <p className="mt-6 text-label text-muted">
            Pages are counted from the start of the PDF, so the printed number can differ.
          </p>
        </div>
      )}
      <section aria-labelledby="manuals" className="mt-auto bg-surface">
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-start justify-between gap-6 px-6 py-8">
          <div className="min-w-0">
            <h2 id="manuals" className="heading text-2xl">
              {documents.length === 1 ? "Manual" : "Manuals"}
            </h2>
            <ul className="mt-3 flex flex-col gap-2">
              {documents.map((document) => (
                <li key={document.id} className="wrap-anywhere">
                  {[document.revision, languageName(document.language)].filter(Boolean).join(", ")}
                  {document.source_url && URL.canParse(document.source_url) && (
                    <>
                      {". "}
                      <a href={document.source_url} rel="noreferrer" className={linkClass}>
                        Get it from {new URL(document.source_url).hostname.replace(/^www\./, "")}
                      </a>
                    </>
                  )}
                  {admin && (
                    <>
                      {". "}
                      <Link href={`/review/manuals/${document.id}`} className={linkClass}>
                        Manage this manual
                      </Link>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
          {admin && (
            <Link
              href={`/review/specs?document=${(source ?? documents[0]).id}`}
              className={outlineButtonClass}
            >
              {specs ? "Correct the specs" : "Check the specs"}
            </Link>
          )}
          {admin && (
            <PictureForm
              itemId={item.id}
              documentId={(source ?? documents[0]).id}
              hasPicture={item.picture !== null}
            />
          )}
          {admin && <AliasForm itemId={item.id} aliases={item.aliases} />}
          {admin && item.kind === "module" && (
            <FunctionForm itemId={item.id} functions={item.functions} />
          )}
        </div>
      </section>
    </>
  );
}

/** Rack width and power rails say nothing about a synth, unless its manual gives them. */
function shownFields(kind: keyof typeof itemKinds, specs: Specs) {
  const always: SpecField[] = ["depth", "midi"];
  return specFields.filter(({ key }) => kind === "module" || always.includes(key) || specs[key]);
}

function SpecTable({
  title,
  first,
  children,
}: {
  title: string;
  first: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h2 className="heading text-2xl">{title}</h2>
      <table className="mt-3 w-full text-left">
        <thead>
          <tr className="border-b-2 text-label *:py-2.5 *:pr-4 *:font-semibold">
            <th scope="col" className="w-1/2">
              {first}
            </th>
            <th scope="col">Value</th>
            <th scope="col">Source</th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </section>
  );
}

function Row({ name, source, children }: { name: string; source: ReactNode; children: ReactNode }) {
  return (
    <tr className="border-b border-line align-top *:py-3 *:pr-4">
      <th scope="row" className="font-normal wrap-anywhere">
        {name}
      </th>
      <td className="font-bold wrap-break-word">{children}</td>
      <td>{source}</td>
    </tr>
  );
}
