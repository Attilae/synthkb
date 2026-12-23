// Stands in for Cloudflare's check of a token: node e2e/turnstile.mjs PORT
//
// The tokens come from the script in helpers.ts. They say what they are for, and like
// the real ones each works once.
import { createServer } from "node:http";

const used = new Set();
createServer(async (request, response) => {
  let body = "";
  for await (const part of request) body += part;
  const answer = (result) => {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(result));
  };
  if (request.method !== "POST") return answer({ ready: true });
  const refuse = (code) => answer({ success: false, "error-codes": [code] });
  const { secret, response: token } = JSON.parse(body);
  if (secret !== "e2e-secret-key") return refuse("invalid-input-secret");
  if (used.has(token)) return refuse("timeout-or-duplicate");
  used.add(token);
  try {
    const { sitekey, action, hostname } = JSON.parse(atob(token));
    if (sitekey !== "e2e-site-key") return refuse("invalid-input-response");
    answer({ success: true, action, hostname });
  } catch {
    refuse("invalid-input-response");
  }
}).listen(Number(process.argv[2]), "127.0.0.1");
