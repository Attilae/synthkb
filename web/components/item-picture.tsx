import type { CatalogItem } from "@/lib/catalog";
import { Faceplate } from "./faceplate";

export type PicturedItem = Pick<CatalogItem, "id" | "kind" | "hp" | "picture">;

/** The product from its manual, or a drawing while there is no picture. Fills its box. */
export function ItemPicture({ item, className = "" }: { item: PicturedItem; className?: string }) {
  if (item.picture) {
    return (
      // Already small, and next/image would keep a copy after the manual is withdrawn.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`/items/${item.id}/photo?v=${item.picture.slice(0, 12)}`}
        // The name is always next to it.
        alt=""
        loading="lazy"
        // Manuals have white pages: multiplied, the white takes the colour behind it.
        className={`size-full object-contain mix-blend-multiply ${className}`}
      />
    );
  }
  if (item.kind === "module" && item.hp) {
    return <Faceplate hp={item.hp} className={`size-full ${className}`} />;
  }
  const Drawing = { module: Panel, synth: Keyboard, other: Box }[item.kind];
  return (
    <svg
      viewBox="0 0 120 90"
      aria-hidden="true"
      className={`size-full fill-background stroke-control stroke-[1.5] ${className}`}
    >
      <Drawing />
    </svg>
  );
}

/** Of no width in particular: the real one is not known. */
function Panel() {
  return (
    <>
      <rect x="38" y="3" width="44" height="84" rx="1.5" />
      {[50, 70].flatMap((x) => [
        <circle key={`${x} knob`} cx={x} cy="22" r="6.5" />,
        <path key={`${x} mark`} d={`M${x} 22v-6.5`} />,
        ...[58, 72].map((y) => <circle key={`${x} ${y}`} cx={x} cy={y} r="4" />),
      ])}
      <path d="M50 38h20" />
    </>
  );
}

function Keyboard() {
  return (
    <>
      <rect x="8" y="20" width="104" height="50" rx="2" />
      {[20, 34, 48, 62].map((x) => (
        <circle key={x} cx={x} cy="31" r="4" />
      ))}
      <rect x="78" y="26" width="26" height="10" rx="1" />
      <path d="M14 42h92v28H14zM27.1 42v28M40.3 42v28M53.4 42v28M66.6 42v28M79.7 42v28M92.9 42v28" />
      <path
        d="M27.1 42v15M40.3 42v15M66.6 42v15M79.7 42v15M92.9 42v15"
        className="stroke-[5]"
      />
    </>
  );
}

function Box() {
  return (
    <>
      <rect x="16" y="24" width="88" height="42" rx="3" />
      <circle cx="34" cy="45" r="8" />
      <path d="M34 45v-8M54 38h38M54 52h24" />
    </>
  );
}
