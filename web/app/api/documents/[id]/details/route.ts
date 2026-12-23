import { tryAiFetch } from "@/lib/ai-service";
import { getCurrentUser } from "@/lib/session";

/** What an uploaded PDF says about itself, to fill in the review form. For admins. */
export async function POST(_: Request, { params }: RouteContext<"/api/documents/[id]/details">) {
  const user = await getCurrentUser();
  const { id } = await params;
  if (user?.role !== "admin" || !/^\d{1,15}$/.test(id)) return new Response(null, { status: 404 });
  const response = await tryAiFetch(user, `/documents/${id}/details`, { method: "POST" });
  if (!response?.ok) return new Response(null, { status: response?.status === 404 ? 404 : 502 });
  return Response.json(await response.json());
}
