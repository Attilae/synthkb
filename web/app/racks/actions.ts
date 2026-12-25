"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { errorCode, tryAiFetch } from "@/lib/ai-service";
import { type Contents, patchError, rackError } from "@/lib/racks";
import { requireUser } from "@/lib/session";

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

/** Returns the rack's id, or an error message. The AI service checks what is in it. */
export async function saveRack(
  rackId: number | null,
  { name, modules, rack }: Contents & { name: string },
): Promise<{ id: number } | { error: string }> {
  if (rackId !== null && !Number.isSafeInteger(rackId)) return { error: rackError("") };
  const user = await requireUser(rackId === null ? "/racks/new" : `/racks/${rackId}`);
  if (!String(name).trim()) return { error: rackError("no_name") };
  const response = await tryAiFetch(
    user,
    rackId === null ? "/racks" : `/racks/${rackId}`,
    send(rackId === null ? "POST" : "PUT", { name, modules, rack }),
  );
  if (!response?.ok) return { error: rackError(response ? await errorCode(response) : "") };
  if (rackId !== null) refresh();
  return response.json();
}

/** Returns an error message, or leads to the list. */
export async function deleteRack(rackId: number): Promise<string> {
  if (!Number.isSafeInteger(rackId)) return rackError("");
  const user = await requireUser(`/racks/${rackId}`);
  const response = await tryAiFetch(user, `/racks/${rackId}`, { method: "DELETE" });
  if (!response?.ok) return rackError(response ? await errorCode(response) : "");
  redirect("/racks");
}

/** The goal comes back with an error, because React clears the form. */
export type SuggestState = { error?: string; goal?: string };

export async function suggest(
  rackId: number,
  _: SuggestState,
  form: FormData,
): Promise<SuggestState> {
  if (!Number.isSafeInteger(rackId)) return { error: rackError("") };
  const user = await requireUser(`/racks/${rackId}`);
  const goal = String(form.get("goal") ?? "").trim();
  const response = await tryAiFetch(
    user,
    `/racks/${rackId}/patches`,
    send("POST", { goal: goal || null }),
  );
  if (!response?.ok) {
    return { goal, error: patchError(response ? await errorCode(response) : "") };
  }
  const { id } = await response.json();
  redirect(`/racks/${rackId}/patches/${id}`);
}
