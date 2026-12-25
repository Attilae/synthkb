"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { errorCode, tryAiFetch } from "@/lib/ai-service";
import { researchError } from "@/lib/research";
import { requireUser } from "@/lib/session";

/** The question comes back with an error, because React clears the form. */
export type StartState = { error?: string; question?: string };

const post = (body?: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export async function start(_: StartState, form: FormData): Promise<StartState> {
  const user = await requireUser("/research");
  const question = String(form.get("question") ?? "").trim();
  const response = await tryAiFetch(user, "/research", post({ question }));
  if (!response?.ok) {
    return { question, error: researchError(response ? await errorCode(response) : "") };
  }
  const { id } = await response.json();
  redirect(`/research/${id}`);
}

/** What the person chose, by call id, so that an error does not clear it. */
export type Choices = Record<string, { use?: string; value?: string }>;
export type DecideState = { error?: string; choices?: Choices };

export async function decide(
  runId: number,
  _: DecideState,
  form: FormData,
): Promise<DecideState> {
  if (!Number.isSafeInteger(runId)) return { error: researchError("") };
  const user = await requireUser(`/research/${runId}`);
  const choices: Choices = {};
  for (const id of form.getAll("call_id").map(String)) {
    choices[id] = {
      use: String(form.get(`use ${id}`) ?? ""),
      value: String(form.get(`value ${id}`) ?? ""),
    };
  }
  const rows = Object.entries(choices);
  if (rows.some(([, { use }]) => use !== "yes" && use !== "no")) {
    return { choices, error: "Choose for every value whether it may be used." };
  }
  if (rows.some(([, { use, value }]) => use === "yes" && !/^\d+(\.\d+)?$/.test(value!.trim()))) {
    return { choices, error: "Write every value as a number, like 14 or 7.5." };
  }
  const decisions = rows.map(([call_id, { use, value }]) =>
    use === "yes" ? { call_id, use: true, value: Number(value) } : { call_id, use: false },
  );
  const response = await tryAiFetch(user, `/research/${runId}/decisions`, post({ decisions }));
  if (!response?.ok) {
    return { choices, error: researchError(response ? await errorCode(response) : "") };
  }
  refresh();
  return {};
}

/** Returns an error message, or nothing. */
export async function goOn(runId: number): Promise<string> {
  if (!Number.isSafeInteger(runId)) return researchError("");
  const user = await requireUser(`/research/${runId}`);
  const response = await tryAiFetch(user, `/research/${runId}/continue`, post());
  if (!response?.ok) return researchError(response ? await errorCode(response) : "");
  refresh();
  return "";
}
