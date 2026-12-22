"use server";

import { redirect } from "next/navigation";
import { errorCode, tryAiFetch } from "@/lib/ai-service";
import { requireAdmin } from "@/lib/session";
import type { Specs } from "@/lib/specs";

export type SpecsAction =
  | { type: "confirm"; specs: Specs }
  | { type: "skip" }
  | { type: "extract" };

const messages: Record<string, string> = {
  already_running: "The specs are already being read. Reload the page in a moment.",
  not_published: "This manual is no longer published. Reload the page.",
  document_not_found: "This manual no longer exists. Reload the page.",
  status_422: "Some values are not valid. Check the numbers and pages.",
};

export async function reviewSpecs(
  documentId: number,
  action: SpecsAction,
): Promise<{ error?: string }> {
  const user = await requireAdmin();
  // Arguments come from the browser, whatever their types say.
  if (!Number.isSafeInteger(documentId) || documentId < 1) throw new Error("Invalid id");
  const path = `/documents/${documentId}/specs` as const;
  const response =
    action.type === "confirm"
      ? await tryAiFetch(user, path, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(action.specs),
        })
      : await tryAiFetch(user, `${path}/${action.type === "skip" ? "skip" : "extract"}`, {
          method: "POST",
        });
  if (!response?.ok) {
    const code = response ? await errorCode(response) : "unavailable";
    return { error: messages[code] ?? "That didn't work. Try again in a moment." };
  }
  redirect(action.type === "extract" ? `/review/specs?document=${documentId}` : "/review/specs");
}
