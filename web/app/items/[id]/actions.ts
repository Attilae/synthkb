"use server";

import { refresh } from "next/cache";
import { errorCode, tryAiFetch } from "@/lib/ai-service";
import { requireAdmin } from "@/lib/session";

export type AliasState = { error?: string; saved?: boolean; text?: string };

export async function saveAliases(_: AliasState, form: FormData): Promise<AliasState> {
  const user = await requireAdmin();
  const id = Number(form.get("item_id"));
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("Invalid id");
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
