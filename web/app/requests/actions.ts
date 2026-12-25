"use server";

import { refresh } from "next/cache";
import { tryAiFetch } from "@/lib/ai-service";
import { requestTitle } from "@/lib/requests";
import { requireUser } from "@/lib/session";

/** The names come back with an error, because React clears the form. */
export type RequestState = {
  error?: string;
  done?: string;
  /** The item page, when we already have the manual. */
  itemId?: number;
  maker?: string;
  name?: string;
};

export async function requestManual(_: RequestState, form: FormData): Promise<RequestState> {
  const user = await requireUser("/requests");
  const maker = String(form.get("maker") ?? "").trim();
  const name = String(form.get("name") ?? "").trim();
  const title = requestTitle({ maker, name });
  const response = await tryAiFetch(user, "/requests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ maker, name }),
  });
  const body = await response?.json().catch(() => null);
  if (response?.ok) {
    refresh();
    if (body.created) return { done: `Requested: ${title}.` };
    return {
      done: body.vote_added
        ? `${title} was already requested, so we added your vote.`
        : `${title} was already requested, and you have voted for it.`,
    };
  }
  const typed = { maker, name };
  switch (body?.detail?.error) {
    case "already_available":
      return { done: `We already have a manual for ${title}.`, itemId: body.detail.item_id };
    case "request_declined":
      return { ...typed, error: `An admin declined this request: ${body.detail.reason}` };
    case "daily_limit":
      return {
        ...typed,
        error: `You can add ${body.detail.limit} requests in 24 hours. You can still vote.`,
      };
  }
  if (response?.status === 422) {
    return { ...typed, error: "Fill in the maker and the name, up to 100 characters each." };
  }
  return { ...typed, error: "That didn't work. Try again in a moment." };
}

/** Returns an error message, or nothing when the vote was saved. */
export async function vote(_: string, form: FormData): Promise<string> {
  const user = await requireUser("/requests");
  const id = Number(form.get("id"));
  if (!Number.isSafeInteger(id) || id < 1) return "That didn't work.";
  const method = form.get("voted") === "true" ? "DELETE" : "PUT";
  const response = await tryAiFetch(user, `/requests/${id}/vote`, { method });
  refresh();
  if (response?.ok) return "";
  return response?.status === 409 || response?.status === 404
    ? "This request was closed."
    : "Not saved. Try again.";
}
