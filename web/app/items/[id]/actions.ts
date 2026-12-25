"use server";

import { refresh } from "next/cache";
import { errorCode, tryAiFetch } from "@/lib/ai-service";
import { functionsIn, type ModuleFunction } from "@/lib/functions";
import { requireAdmin } from "@/lib/session";
import { cutoutIn } from "@/lib/uploads";

export type AliasState = { error?: string; saved?: boolean; text?: string };

function itemId(form: FormData): number {
  const id = Number(form.get("item_id"));
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("Invalid id");
  return id;
}

export async function saveAliases(_: AliasState, form: FormData): Promise<AliasState> {
  const user = await requireAdmin();
  const id = itemId(form);
  const text = String(form.get("aliases") ?? "");
  const aliases = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const response = await tryAiFetch(user, `/items/${id}/aliases`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ aliases }),
  });
  if (!response?.ok) {
    const code = response ? await errorCode(response) : "unavailable";
    return {
      text,
      error:
        code === "status_422"
          ? "Use up to 20 names of at most 100 characters, each with a letter or digit."
          : "That wasn't saved. Try again in a moment.",
    };
  }
  refresh();
  const saved: { aliases: string[] } = await response.json();
  return { saved: true, text: saved.aliases.join("\n") };
}

export type FunctionState = { error?: string; saved?: boolean; functions?: ModuleFunction[] };

export async function saveFunctions(_: FunctionState, form: FormData): Promise<FunctionState> {
  const user = await requireAdmin();
  const functions = functionsIn(form) as ModuleFunction[];
  const response = await tryAiFetch(user, `/items/${itemId(form)}/functions`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ functions }),
  });
  if (!response?.ok) {
    return { functions, error: "That wasn't saved. Try again in a moment." };
  }
  refresh();
  return { saved: true, functions: (await response.json()).functions };
}

export async function savePicture(_: object, form: FormData): Promise<{ error?: string }> {
  const user = await requireAdmin();
  const cutout = cutoutIn(form);
  const picture = cutout && { document_id: Number(form.get("document_id")), cutout };
  const response = await tryAiFetch(user, `/items/${itemId(form)}/picture`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ picture }),
  });
  if (!response?.ok) return { error: "That wasn't saved. Try again in a moment." };
  refresh();
  return {};
}
