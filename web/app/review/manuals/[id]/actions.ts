"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { errorCode, tryAiFetch } from "@/lib/ai-service";
import { chunkingProblem } from "@/lib/manuals";
import { requireAdmin } from "@/lib/session";

export type ManualState = { error?: string; saved?: boolean };

const messages: Record<string, string> = {
  document_not_found: "This manual no longer exists.",
  item_not_found: "That item no longer exists. Choose another one.",
  item_required: "Choose an item first.",
  not_editable: "This manual was withdrawn or rejected. Reload the page.",
  not_ingestible: "This manual can't be prepared now. Reload the page.",
  already_running: "It is being prepared right now. Try again in a moment.",
};

async function send(
  method: "PUT" | "POST" | "DELETE",
  path: string,
  body?: object,
): Promise<ManualState> {
  const user = await requireAdmin();
  const response = await tryAiFetch(user, `/documents/${path}`, {
    method,
    ...(body && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  if (response?.ok) return { saved: true };
  const code = response ? await errorCode(response) : "unavailable";
  return { error: messages[code] ?? "That didn't work. Try again in a moment." };
}

/** Ids arrive from the browser, so they are checked before going into a path. */
function documentId(form: FormData): number {
  const id = Number(form.get("document_id"));
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("Invalid id");
  return id;
}

export async function saveDetails(_: ManualState, form: FormData): Promise<ManualState> {
  const text = (name: string) => String(form.get(name) ?? "").trim() || null;
  const link = text("source_url");
  if (link && !(/^https?:\/\//i.test(link) && URL.canParse(link))) {
    return { error: "The link must start with http:// or https://." };
  }
  const state = await send("PUT", `${documentId(form)}`, {
    item_id: Number(form.get("item_id")) || null,
    revision: text("revision"),
    language: text("language") ?? "en",
    source_url: link,
    rights_note: text("rights_note"),
  });
  if (state.saved) refresh();
  return state;
}

export async function splitAgain(_: ManualState, form: FormData): Promise<ManualState> {
  const size = (name: string) => {
    const value = String(form.get(name) ?? "").trim();
    return value ? Number(value) : NaN;
  };
  const chunking = { characters: size("characters"), overlap: size("overlap") };
  const error = chunkingProblem(chunking);
  if (error) return { error };
  const state = await send("POST", `${documentId(form)}/ingest`, chunking);
  if (state.saved) refresh();
  return state;
}

export async function deleteManual(_: ManualState, form: FormData): Promise<ManualState> {
  const state = await send("DELETE", `${documentId(form)}`);
  if (state.error) return state;
  redirect("/review?status=approved");
}
