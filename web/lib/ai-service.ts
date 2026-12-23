import "server-only";

import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { type Caller, signAiToken } from "./ai-token";

/**
 * Call the AI service as this user or visitor, or as nobody with null, which can only
 * read public lists. The browser never calls the service directly.
 */
export async function aiFetch(
  caller: Caller | null,
  path: `/${string}`,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (caller) {
    // A token holds the time, so it cannot be made while a page is prerendered.
    await connection();
    headers.set("Authorization", `Bearer ${await signAiToken(caller)}`);
  }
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
export async function aiGet<T>(caller: Caller | null, path: `/${string}`): Promise<T | null> {
  const response = await tryAiFetch(caller, path);
  if (response?.ok) return response.json();
  if (response) console.error(`AI service: ${response.status} for ${path}`);
  return null;
}

/** The `error` code of a refused request, as raised by error() in documents.py. */
export async function errorCode(response: Response): Promise<string> {
  const body = await response.json().catch(() => null);
  return body?.detail?.error ?? `status_${response.status}`;
}
