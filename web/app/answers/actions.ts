"use server";

import { redirect } from "next/navigation";
import { errorCode, tryAiFetch } from "@/lib/ai-service";
import type { Caller } from "@/lib/ai-token";
import { askError } from "@/lib/answers";
import { fetchAnswer, startVisitor } from "@/lib/asker";
import { getCurrentUser } from "@/lib/session";
import { isHuman } from "@/lib/turnstile";

/** The question comes back with an error, because React clears the form. */
export type AskState = {
  error?: string;
  question?: string;
  /** An account would help. */
  needsAccount?: boolean;
};

const json = { "Content-Type": "application/json" };

export async function ask(_: AskState, form: FormData): Promise<AskState> {
  const question = String(form.get("question") ?? "").trim();
  const refuse = (code: string): AskState => ({
    error: askError(code),
    question,
    needsAccount: ["not_human", "visitor_limit", "visitor_busy"].includes(code),
  });
  let asker: Caller | null = await getCurrentUser();
  if (!asker) {
    // Before anything that costs money.
    if (!(await isHuman(form.get("token"), "ask"))) return refuse("not_human");
    asker = await startVisitor();
  }
  const itemId = form.get("item_id");
  const rackId = form.get("rack_id");
  const response = await tryAiFetch(asker, "/answers", {
    method: "POST",
    headers: json,
    body: JSON.stringify({
      question,
      ...(itemId && { item_id: Number(itemId) }),
      ...(rackId && { rack_id: Number(rackId) }),
    }),
  });
  if (!response?.ok) {
    return refuse(response ? await errorCode(response) : "unavailable");
  }
  const { id } = await response.json();
  redirect(`/answers/${id}`);
}

/** Returns whether the rating was saved. */
export async function rate(answerId: number, helpful: boolean): Promise<boolean> {
  if (!Number.isSafeInteger(answerId)) return false;
  const response = await fetchAnswer(`/answers/${answerId}/feedback`, {
    method: "PUT",
    headers: json,
    body: JSON.stringify({ helpful: helpful === true }),
  });
  return response?.ok ?? false;
}
