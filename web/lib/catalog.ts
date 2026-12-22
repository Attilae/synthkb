// The public catalog from ai/src/synthkb/catalog.py.

import type { Specs } from "./specs";
import { type Item, itemKinds } from "./uploads";

export type CatalogItem = Item & { aliases: string[]; hp: number | null };

export type PublishedManual = {
  id: number;
  type: string;
  revision: string | null;
  language: string;
  source_url: string | null;
};

export type ItemPage = Item & {
  specs: Specs | null;
  specs_document_id: number | null;
  documents: PublishedManual[];
};

export type CatalogFilter = { q: string; kind: string; maker: string };

/** So "pamelas" finds "Pamela's" and "0coast" finds "0-Coast". */
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "");

export function filterItems(items: CatalogItem[], { q, kind, maker }: CatalogFilter) {
  const words = plain(q).split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    const text = plain([item.maker, item.name, ...item.aliases].join(" "));
    return (
      (!(kind in itemKinds) || item.kind === kind) &&
      (!maker || item.maker === maker) &&
      words.every((word) => text.includes(word))
    );
  });
}

/** The cited page in the maker's own PDF, when the source link is one. */
export function sourcePage(url: string | null | undefined, page: number): string | undefined {
  if (!url || !URL.canParse(url)) return undefined;
  const { protocol, pathname } = new URL(url);
  if (!/^https?:$/.test(protocol) || !/\.pdf$/i.test(pathname)) return undefined;
  return `${url.split("#")[0]}#page=${page}`;
}
