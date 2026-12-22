"use server";

import { redirect } from "next/navigation";
import { errorCode, tryAiFetch } from "@/lib/ai-service";
import { requireAdmin } from "@/lib/session";

const messages: Record<string, string> = {
  request_closed: "This request, or the one you chose, was already closed. Reload the page.",
  request_not_found: "That request no longer exists. Reload the page.",
  item_not_published: "That item has no published manual now. Choose another one.",
};

/** One form per decision; `action` says which. */
export async function decide(_: string, form: FormData): Promise<string> {
  const user = await requireAdmin();
  const id = Number(form.get("id"));
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("Invalid id");
  const action = form.get("action");
  let body: object | undefined;
  if (action === "decline") {
    const reason = String(form.get("reason") ?? "").trim();
    if (!reason) return "Give a reason first.";
    body = { reason };
  } else if (action === "merge") {
    if (!form.get("into")) return "Choose a request first.";
    body = { into: Number(form.get("into")) };
  } else if (action === "fulfil") {
    if (!form.get("item_id")) return "Choose an item first.";
    body = { item_id: Number(form.get("item_id")) };
  } else if (action !== "accept") {
    throw new Error("Invalid action");
  }
  const response = await tryAiFetch(user, `/requests/${id}/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  if (!response?.ok) {
    const code = response ? await errorCode(response) : "unavailable";
    return messages[code] ?? "That didn't work. Try again in a moment.";
  }
  redirect(action === "accept" ? `/review/requests?id=${id}` : "/review/requests");
}
