"use server";

import { refresh } from "next/cache";
import { cancelInvite, invite } from "@/lib/invites";
import { requireAdmin } from "@/lib/session";

/** The address comes back with an error, because React clears the form. */
export type InviteState = { error?: string; sent?: string; email?: string };

export async function sendInvite(_: InviteState, form: FormData): Promise<InviteState> {
  const admin = await requireAdmin();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email)) {
    return { error: "Write one email address.", email };
  }
  try {
    if ((await invite(email, admin.id)) === "has_account") {
      return { error: `${email} already has an account.`, email };
    }
  } catch (error) {
    console.error("could not send an invitation", error);
    return { error: "The invitation could not be sent. Try again.", email };
  }
  refresh();
  return { sent: email };
}

export async function removeInvite(form: FormData): Promise<void> {
  await requireAdmin();
  await cancelInvite(String(form.get("id")));
  refresh();
}
