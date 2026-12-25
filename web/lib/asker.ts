import "server-only";

import { cookies, headers } from "next/headers";
import { cache } from "react";
import { tryAiFetch } from "./ai-service";
import type { Caller, Visitor } from "./ai-token";
import { getCurrentUser } from "./session";
import { hashAddress, newVisitorCookie, readVisitorCookie } from "./visitor-id";

const COOKIE = "visitor";
const MONTH = 30 * 24 * 60 * 60;

const visitorFrom = async (cookie: string | undefined): Promise<Visitor | null> => {
  const id = readVisitorCookie(cookie);
  return id ? { id, role: "visitor", address: hashAddress(await headers()) } : null;
};

/** Someone without an account. Sets their cookie, so only call it from an action. */
export async function startVisitor(): Promise<Visitor> {
  const store = await cookies();
  const kept = store.get(COOKIE)?.value;
  const value = readVisitorCookie(kept) ? kept! : newVisitorCookie();
  store.set(COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.BETTER_AUTH_URL?.startsWith("https:") ?? false,
    maxAge: MONTH,
    path: "/",
  });
  return (await visitorFrom(value))!;
}

/**
 * Who this browser has asked questions as: the account, and the visitor from before
 * they signed in. Answers stay with whoever asked. Moving them to the account would
 * give the visitor three new questions.
 */
export const getAskers = cache(async (): Promise<Caller[]> => {
  const [user, store] = await Promise.all([getCurrentUser(), cookies()]);
  const visitor = await visitorFrom(store.get(COOKIE)?.value);
  return [user, visitor].filter((asker) => asker !== null);
});

/** Call an answer's route as whoever in this browser asked it. 404 if nobody did. */
export async function fetchAnswer(
  path: `/answers/${string}`,
  init?: RequestInit,
): Promise<Response | null> {
  let response: Response | null = new Response(null, { status: 404 });
  for (const asker of await getAskers()) {
    response = await tryAiFetch(asker, path, init);
    if (response?.status !== 404) return response;
  }
  return response;
}
