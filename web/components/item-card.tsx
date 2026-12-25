import Link from "next/link";
import type { ReactNode } from "react";
import { functionNames } from "@/lib/functions";
import { itemKinds } from "@/lib/uploads";
import type { CatalogItem } from "@/lib/catalog";
import { ItemPicture } from "./item-picture";

/** A synth or module that leads to its page. Put it in a list. */
export function ItemCard({ item, note }: { item: CatalogItem; note?: ReactNode }) {
  const facts = [
    itemKinds[item.kind],
    ...functionNames(item.functions),
    item.hp !== null && `${item.hp} HP`,
  ].filter(Boolean);
  return (
    <Link
      href={`/items/${item.id}`}
      className="group flex h-full flex-col overflow-hidden rounded-md border-[1.5px] border-line bg-background hover:border-foreground"
    >
      {/* Placed absolutely, because a tall panel would stretch the box. */}
      <span className="relative block aspect-4/3 bg-surface">
        <span className="absolute inset-4 sm:inset-5">
          <ItemPicture item={item} />
        </span>
      </span>
      <span className="flex grow flex-col p-3.5 sm:p-4">
        <span className="text-label wrap-anywhere">{item.maker}</span>
        <span className="text-lg/snug font-bold wrap-anywhere group-hover:underline sm:text-xl/snug">
          {item.name}
        </span>
        <span className="mt-1.5 text-label text-muted">{facts.join(", ")}</span>
        {note && <span className="mt-1.5 text-label">{note}</span>}
      </span>
    </Link>
  );
}

export const cardGridClass = "grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-3 xl:grid-cols-4";
