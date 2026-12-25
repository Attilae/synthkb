import { tryAiFetch } from "@/lib/ai-service";
import { getCurrentUser } from "@/lib/session";

/** An uploaded PDF, for admins. The storage bucket has no public address. */
export async function GET(_: Request, { params }: RouteContext<"/api/documents/[id]/file">) {
  const user = await getCurrentUser();
  const { id } = await params;
  if (user?.role !== "admin" || !/^\d{1,15}$/.test(id)) return new Response(null, { status: 404 });
  const response = await tryAiFetch(user, `/documents/${id}/file`);
  if (!response?.ok) {
    return new Response("The PDF is unavailable.", { status: response?.status === 404 ? 404 : 502 });
  }
  return new Response(response.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="document-${id}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
