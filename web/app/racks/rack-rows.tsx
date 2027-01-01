import type { CatalogItem } from "@/lib/catalog";
import { itemTitle } from "@/lib/uploads";

/** Pixels for 1 HP, which makes a panel about 200 high. */
const SCALE = 8;
/** Narrower than this, the names could not be read. */
const READABLE = 640;

/** One way to place the modules, drawn to scale: 1 HP is 5.08 mm of 128.5 mm. */
export function RackRows({
  rows,
  widths,
  catalog,
}: {
  rows: string[][];
  widths: number[];
  catalog: CatalogItem[];
}) {
  const hpOf = new Map(catalog.map((item) => [itemTitle(item), item.hp]));
  const widest = Math.max(...widths);
  const width = widest * SCALE;
  return (
    <figure className="mt-8">
      <figcaption className="mb-3">
        <h2 className="heading text-2xl">One way to place them</h2>
      </figcaption>
      {/* A wide case scrolls on a phone. */}
      <div tabIndex={0} role="group" aria-label="Rows of the case" className="overflow-x-auto pb-2">
        <ol
          className="max-w-full space-y-2"
          style={{ width, minWidth: Math.min(width, READABLE) }}
        >
          {rows.map((names, row) => (
            <li
              key={row}
              aria-label={`Row ${row + 1}`}
              className="flex rounded-sm bg-foreground p-1"
              style={{
                width: `${(widths[row] / widest) * 100}%`,
                aspectRatio: (widths[row] * 5.08) / 128.5,
              }}
            >
              <ul className="flex size-full">
                {names.map((name, index) => (
                  <li
                    key={index}
                    title={name}
                    className="flex items-center justify-center overflow-hidden rounded-[2px] border border-foreground bg-surface"
                    style={{ width: `${((hpOf.get(name) ?? 0) / widths[row]) * 100}%` }}
                  >
                    <span className="max-h-full rotate-180 truncate py-1 text-xs font-semibold [writing-mode:vertical-rl]">
                      {name}
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </div>
    </figure>
  );
}
