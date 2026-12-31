import { requireMcpAuth } from "@better-auth/mcp";
import { tryAiFetch } from "@/lib/ai-service";
import { auth } from "@/lib/auth";
import { mcpResource, READ_SCOPE } from "@/lib/mcp";
import { isActive } from "@/lib/users";

// A question has at most 500 characters and a rack 100 modules.
const MAX_BYTES = 50_000;

const isForwarded = (name: string) =>
  name === "accept" || name === "content-type" || name.startsWith("mcp-");

/**
 * The public door to the MCP tools of the AI service, which has no public address.
 * The token of the assistant stops here: the service gets our own short one.
 */
export async function POST(request: Request) {
  // Assistants call this from their servers. A browser on another site has no business here.
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(mcpResource()).origin) return new Response(null, { status: 403 });
  return forward(request);
}

const forward = requireMcpAuth(
  auth,
  async (request, { sub }) => {
    // A token lives for an hour, so ask the database whether the account still may.
    if (!sub || !(await isActive(sub))) return new Response(null, { status: 403 });
    const body = await request.text();
    if (body.length > MAX_BYTES) return new Response(null, { status: 413 });
    // Never as an admin: an assistant follows what it reads, and that includes manuals.
    const response = await tryAiFetch({ id: sub, role: "user" }, "/mcp", {
      method: "POST",
      headers: [...request.headers].filter(([name]) => isForwarded(name)),
      body,
    });
    if (!response) return new Response(null, { status: 503 });
    return new Response(response.body, {
      status: response.status,
      headers: {
        "Content-Type": response.headers.get("Content-Type") ?? "application/json",
        "Cache-Control": "no-store",
      },
    });
  },
  { resource: mcpResource(), requiredScopes: [READ_SCOPE], challengeScopes: [READ_SCOPE] },
);
