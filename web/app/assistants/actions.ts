"use server";

import { refresh } from "next/cache";
import { disconnect } from "@/lib/connections";
import { requireUser } from "@/lib/session";

export type DisconnectState = { error?: string };

export async function disconnectAssistant(
  _: DisconnectState,
  form: FormData,
): Promise<DisconnectState> {
  const user = await requireUser("/assistants");
  try {
    await disconnect(user.id, String(form.get("client")));
  } catch (error) {
    console.error("could not disconnect an assistant", error);
    return { error: "It is still connected. Try again." };
  }
  refresh();
  return {};
}
