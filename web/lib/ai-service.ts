import "server-only";

import { signAiToken } from "./ai-token";
import type { CurrentUser } from "./session";

/** Call the AI service as this user. The browser never calls it directly. */
export async function aiFetch(
  user: CurrentUser,
  path: `/${string}`,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${await signAiToken(user)}`);
  const base = process.env.AI_SERVICE_URL || "http://localhost:8000";
  return fetch(new URL(path, base), { ...init, headers });
}
