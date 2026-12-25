"use server";

import { redirect } from "next/navigation";
import { errorCode, tryAiFetch } from "@/lib/ai-service";
import { functionsIn } from "@/lib/functions";
import { requireAdmin } from "@/lib/session";
import { cutoutIn } from "@/lib/uploads";

export type ReviewState = { error?: string };

const messages: Record<string, string> = {
  already_reviewed: "Someone has already reviewed this upload. Reload the page.",
  unreadable_pdf: "That picture could not be cut from the PDF. Choose another one or none.",
  item_exists: "That item already exists. Choose it from the items we have.",
  item_not_found: "That item no longer exists. Choose another one.",
  not_withdrawable: "It is no longer published. Reload the page.",
  already_running: "It is already being prepared. Reload the page.",
};

async function send(path: `/${string}`, body?: object): Promise<ReviewState> {
  const user = await requireAdmin();
  const response = await tryAiFetch(user, path, {
    method: "POST",
    ...(body && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  if (response?.ok) return {};
  const code = response ? await errorCode(response) : "unavailable";
  return { error: messages[code] ?? "That didn't work. Try again in a moment." };
}

/** Ids arrive from the browser, so they are checked before going into a path. */
function number(value: FormDataEntryValue | null): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("Invalid id");
  return id;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export async function approve(_: ReviewState, form: FormData): Promise<ReviewState> {
  let body;
  if (form.get("item") === "existing") {
    if (!form.get("item_id")) return { error: "Choose an item first." };
    body = { item_id: number(form.get("item_id")) };
  } else {
    const [maker, name] = [text(form, "maker"), text(form, "name")];
    if (!maker || !name) return { error: "Fill in the maker and name first." };
    body = { new_item: { maker, name, kind: text(form, "kind"), functions: functionsIn(form) } };
  }
  const state = await send(`/submissions/${number(form.get("submission_id"))}/approve`, {
    ...body,
    picture: cutoutIn(form),
  });
  if (state.error) return state;
  redirect("/review");
}

export async function reject(_: ReviewState, form: FormData): Promise<ReviewState> {
  const reason = text(form, "reason");
  if (!reason) return { error: "Give a reason first." };
  const state = await send(`/submissions/${number(form.get("submission_id"))}/reject`, { reason });
  if (state.error) return state;
  redirect("/review");
}

export async function withdraw(_: ReviewState, form: FormData): Promise<ReviewState> {
  const reason = text(form, "reason");
  if (!reason) return { error: "Give a reason first." };
  const state = await send(`/documents/${number(form.get("document_id"))}/withdraw`, { reason });
  if (state.error) return state;
  redirect(`/review?status=approved&id=${number(form.get("submission_id"))}`);
}

export async function retry(_: ReviewState, form: FormData): Promise<ReviewState> {
  const state = await send(`/documents/${number(form.get("document_id"))}/ingest`);
  if (state.error) return state;
  redirect(`/review?status=approved&id=${number(form.get("submission_id"))}`);
}
