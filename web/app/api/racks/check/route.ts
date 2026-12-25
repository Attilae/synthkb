import { tryAiFetch } from "@/lib/ai-service";

// More than the largest rack needs.
const MAX_BYTES = 20_000;

/**
 * The sums of a rack while someone plans it, with or without an account. Not a Server
 * Action: those wait for each other, and cannot be cancelled when the rack changes.
 */
export async function POST(request: Request) {
  const body = await request.text();
  if (body.length > MAX_BYTES) return new Response(null, { status: 413 });
  const response = await tryAiFetch(null, "/racks/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  if (!response) return new Response(null, { status: 503 });
  return new Response(response.body, {
    status: response.status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
