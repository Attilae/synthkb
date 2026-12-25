import { tryAiFetch } from "@/lib/ai-service";

/** The product's picture from its manual. `picture` next to this is the one for shared links. */
export async function GET(_: Request, { params }: RouteContext<"/items/[id]/photo">) {
  const { id } = await params;
  if (!/^\d{1,15}$/.test(id)) return new Response(null, { status: 404 });
  const response = await tryAiFetch(null, `/catalog/${id}/picture`);
  if (!response?.ok) return new Response(null, { status: response?.status === 404 ? 404 : 502 });
  return new Response(response.body, {
    headers: {
      "Content-Type": "image/webp",
      // Not longer: it has to go when its manual is withdrawn.
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
