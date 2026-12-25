// The public catalog from ai/src/synthkb/catalog.py.

import type { ModuleFunction } from "./functions";
import type { Specs } from "./specs";
import { type Item, itemKinds, itemTitle } from "./uploads";

export type CatalogItem = Item & {
  aliases: string[];
  /** At most two, the main one first. */
  functions: ModuleFunction[];
  hp: number | null;
  /** A hash that changes with the picture, or null without one. */
  picture: string | null;
};

export type PublishedManual = {
  id: number;
  type: string;
  revision: string | null;
  language: string;
  source_url: string | null;
};

export type ItemPage = Item & {
  aliases: string[];
  functions: ModuleFunction[];
  specs: Specs | null;
  specs_document_id: number | null;
  picture: string | null;
  documents: PublishedManual[];
};

export const kindNames = {
  module: "Eurorack module",
  synth: "Synthesizer",
  other: "Other equipment",
};

const nouns = { module: "a Eurorack module", synth: "a synthesizer", other: "" };

/** For search results and shared links. Its specs are only ever ones an admin checked. */
export function itemDescription(item: ItemPage): string {
  const { hp, depth, current_plus_12v_ma: current } = item.specs ?? {};
  const facts = [
    itemTitle(item),
    nouns[item.kind],
    item.kind === "module" && hp && `${hp.value} HP wide`,
    depth && `${depth.value} mm deep`,
    item.kind === "module" && current && `${current.value} mA at +12 V`,
  ].filter(Boolean);
  const ask = item.specs ? "See its checked specs, or ask" : "Ask";
  return `${facts.join(", ")}. ${ask} its manual and get answers with the page they are on.`;
}

/** The items to show as cards, in this order. Those that are no longer public are left out. */
export function pickItems(items: CatalogItem[] | null, ids: number[]): CatalogItem[] {
  const byId = new Map(items?.map((item) => [item.id, item]));
  return [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
}

export type CatalogFilter = {
  q: string;
  kind: string;
  maker: string;
  /** An item needs all of them, in any order. */
  functions: string[];
};

/** So "pamelas" finds "Pamela's" and "0coast" finds "0-Coast". */
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "");

export function filterItems(items: CatalogItem[], { q, kind, maker, functions }: CatalogFilter) {
  const words = plain(q).split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    const text = plain([item.maker, item.name, ...item.aliases].join(" "));
    return (
      (!(kind in itemKinds) || item.kind === kind) &&
      (!maker || item.maker === maker) &&
      functions.every((name) => (item.functions as string[]).includes(name)) &&
      words.every((word) => text.includes(word))
    );
  });
}

/** Letters to add, drop, change or swap to get from a to b, as in names.py. */
function edits(a: string, b: string): number {
  let previous: number[] = [];
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    [previous, before, row] = [before, row, [i]];
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(
        before[j] + 1,
        row[j - 1] + 1,
        before[j - 1] + Number(a[i - 1] !== b[j - 1]),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        cost = Math.min(cost, previous[j - 2] + 1);
      }
      row.push(cost);
    }
  }
  return row[b.length];
}

/** Items with a name close to what was typed, for when nothing matches. */
export function closeItems(items: CatalogItem[], q: string): CatalogItem[] {
  const compact = (text: string) => plain(text).replace(/\s/g, "");
  const digits = (text: string) => (text.match(/\d+/g) ?? []).join(" ");
  const typed = compact(q);
  if (typed.length < 4) return [];
  return items
    .map((item) => {
      const names = [item.name, ...item.aliases];
      const distances = [...names, ...names.map((name) => `${item.maker} ${name}`), item.maker]
        .map(compact)
        .filter((name) => name.length >= 5 && digits(name) === digits(typed))
        .map((name) => ({ distance: edits(typed, name), allowed: name.length < 9 ? 1 : 2 }))
        .filter(({ distance, allowed }) => distance <= allowed)
        .map(({ distance }) => distance);
      return { item, distance: Math.min(...distances) };
    })
    .filter(({ distance }) => distance < Infinity)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 3)
    .map(({ item }) => item);
}

/** The cited page in the maker's own PDF, when the source link is one. */
export function sourcePage(url: string | null | undefined, page: number): string | undefined {
  if (!url || !URL.canParse(url)) return undefined;
  const { protocol, pathname } = new URL(url);
  if (!/^https?:$/.test(protocol) || !/\.pdf$/i.test(pathname)) return undefined;
  return `${url.split("#")[0]}#page=${page}`;
}
