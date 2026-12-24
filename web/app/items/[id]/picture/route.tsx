import { kindNames } from "@/lib/catalog";
import { sharePicture } from "@/lib/share-picture";
import { getItem } from "../get-item";

/** The picture for links to an item. Like the page, it only shows checked specs. */
export async function GET(_: Request, { params }: RouteContext<"/items/[id]/picture">) {
  const item = await getItem((await params).id);
  if (!item) return new Response(null, { status: 503 });
  if (item === "missing") return new Response(null, { status: 404 });
  const hp = item.kind === "module" ? item.specs?.hp?.value : undefined;
  return sharePicture({
    above: item.maker,
    title: item.name,
    below: hp ? `${kindNames[item.kind]}, ${hp} HP wide` : kindNames[item.kind],
    hp,
  });
}
