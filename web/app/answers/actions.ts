"use server";

import { redirect } from "next/navigation";
import { errorCode, tryAiFetch } from "@/lib/ai-service";
import { askError } from "@/lib/answers";
import { requireUser } from "@/lib/session";

/** The question comes back with an error, because React clears the form. */
export type AskState = { error?: string; question?: string };

const json = { "Content-Type": "application/json" };

export async function ask(_: AskState, form: FormData): Promise<AskState> {
  const user = await requireUser();
  const question = String(form.get("question") ?? "").trim();
  const itemId = form.get("item_id");
  const response = await tryAiFetch(user, "/answers", {
    method: "POST",
    headers: json,
    body: JSON.stringify({ question, ...(itemId && { item_id: Number(itemId) }) }),
  });
  if (!response?.ok) {
    return { error: askError(response ? await errorCode(response) : "unavailable"), question };
  }
  const { id } = await response.json();
  redirect(`/answers/${id}`);
}

/** Returns whether the rating was saved. */
export async function rate(answerId: number, helpful: boolean): Promise<boolean> {
  const user = await requireUser();
  if (!Number.isSafeInteger(answerId)) return false;
  const response = await tryAiFetch(user, `/answers/${answerId}/feedback`, {
    method: "PUT",
    headers: json,
    body: JSON.stringify({ helpful: helpful === true }),
  });
  return response?.ok ?? false;
}
