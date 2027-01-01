import { requireMcpAuth } from "@better-auth/mcp";
import { tryAiFetch } from "@/lib/ai-service";
import { auth } from "@/lib/auth";
import { mcpResource, READ_SCOPE } from "@/lib/mcp";
import { siteUrl } from "@/lib/site-url";
import { assistantAccess } from "@/lib/users";

// A question has at most 500 characters and a rack 100 modules.
const MAX_BYTES = 50_000;

const isForwarded = (name: string) =>
  name === "accept" || name === "content-type" || name.startsWith("mcp-");

function refuse(status: number, message: string, headers?: HeadersInit): Response {
  const error = { code: -32000, message };
  return Response.json({ jsonrpc: "2.0", id: null, error }, { status, headers });
}

/** Makes the assistant ask the person again, instead of showing them an error. */
const askAgain = () =>
  refuse(401, "This app was disconnected from Synth KB. Connect it again.", {
    "WWW-Authenticate": `Bearer error="invalid_token", scope="${READ_SCOPE}", resource_metadata="${siteUrl("/.well-known/oauth-protected-resource/mcp")}"`,
  });

/**
 * The public door to the MCP tools of the AI service, which has no public address.
 * The token of the assistant stops here: the service gets our own short one.
 */
export async function POST(request: Request) {
  // Assistants call this from their servers. A browser on another site has no business here.
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(mcpResource()).origin) {
    return refuse(403, "Other websites cannot use this.");
  }
  return forward(request);
}

const forward = requireMcpAuth(
  auth,
  async (request, { sub, azp }) => {
    if (!sub || typeof azp !== "string") return askAgain();
    switch (await assistantAccess(sub, azp)) {
      case "blocked":
        return refuse(403, "This account cannot be used.");
      case "not_a_tester":
        return refuse(403, "This account cannot connect assistants to Synth KB yet.");
      case "disconnected":
        return askAgain();
    }
    const body = await request.text();
    if (body.length > MAX_BYTES) return refuse(413, "This request is too long.");
    // Never as an admin: an assistant follows what it reads, and that includes manuals.
    const response = await tryAiFetch({ id: sub, role: "user" }, "/mcp", {
      method: "POST",
      headers: [...request.headers].filter(([name]) => isForwarded(name)),
      body,
    });
    if (!response) return refuse(503, "Synth KB is not available right now. Try again later.");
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
