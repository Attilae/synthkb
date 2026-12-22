import { errorCode, tryAiFetch } from "@/lib/ai-service";
import { getCurrentUser } from "@/lib/session";
import { MAX_UPLOAD_BYTES } from "@/lib/uploads";

const refuse = (error: string, status: number) => Response.json({ error }, { status });

/**
 * Pass a PDF on to the AI service without holding it in memory. A Server Action
 * would buffer it and stop at 1 MB. Another site cannot post here: browsers ask
 * permission before sending application/pdf across origins, and get none.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return refuse("signed_out", 401);
  if (request.headers.get("content-type") !== "application/pdf") return refuse("not_a_pdf", 415);
  // The AI service also counts bytes as they arrive. This answers before sending any.
  const length = request.headers.get("content-length");
  if (Number(length) > MAX_UPLOAD_BYTES) return refuse("file_too_large", 413);

  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    body: request.body,
    duplex: "half",
    headers: { "Content-Type": "application/pdf" },
  };
  const { search } = new URL(request.url);
  const response = await tryAiFetch(user, `/documents${search}`, init);
  if (!response) return refuse("unavailable", 502);
  if (!response.ok) {
    const code = await errorCode(response);
    if (response.status >= 500) console.error(`AI service: ${response.status} for an upload`);
    return refuse(code, response.status >= 500 ? 502 : response.status);
  }
  return new Response(null, { status: 201 });
}
