import { tryAiFetch } from "@/lib/ai-service";
import { getCurrentUser } from "@/lib/session";

/** Pictures found in an uploaded PDF, to choose one for its item. For admins. */
export async function GET(_: Request, { params }: RouteContext<"/api/documents/[id]/pictures">) {
  const user = await getCurrentUser();
  const { id } = await params;
  if (user?.role !== "admin" || !/^\d{1,15}$/.test(id)) return new Response(null, { status: 404 });
  const response = await tryAiFetch(user, `/documents/${id}/pictures`);
  if (!response?.ok) return new Response(null, { status: response?.status === 404 ? 404 : 502 });
  return Response.json(await response.json(), { headers: { "Cache-Control": "private, no-store" } });
}
