import "server-only";

import { unstable_rethrow } from "next/navigation";
import { signAiToken } from "./ai-token";
import type { CurrentUser } from "./session";

/**
 * Call the AI service as this user, or as a visitor with null. Visitors may only
 * read the catalog. The browser never calls the service directly.
 */
export async function aiFetch(
  user: CurrentUser | null,
  path: `/${string}`,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (user) headers.set("Authorization", `Bearer ${await signAiToken(user)}`);
  const base = process.env.AI_SERVICE_URL || "http://localhost:8000";
  return fetch(new URL(path, base), { ...init, headers });
}

/** Like aiFetch, but null when the service cannot be reached. */
export async function tryAiFetch(
  ...args: Parameters<typeof aiFetch>
): Promise<Response | null> {
  try {
    return await aiFetch(...args);
  } catch (error) {
    // Next.js cancels fetches this way while prefetching. That is not an outage.
    unstable_rethrow(error);
    console.error(`AI service: no answer for ${args[1]}`, error);
    return null;
  }
}

/** Read JSON, or null if the service is down or refuses. */
export async function aiGet<T>(user: CurrentUser | null, path: `/${string}`): Promise<T | null> {
  const response = await tryAiFetch(user, path);
  if (response?.ok) return response.json();
  if (response) console.error(`AI service: ${response.status} for ${path}`);
  return null;
}

/** The `error` code of a refused request, as raised by error() in documents.py. */
export async function errorCode(response: Response): Promise<string> {
  const body = await response.json().catch(() => null);
  return body?.detail?.error ?? `status_${response.status}`;
}
