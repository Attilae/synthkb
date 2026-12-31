"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { cancelInvite, invite } from "@/lib/invites";
import { requireAdmin } from "@/lib/session";
import { setAssistants } from "@/lib/users";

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

export type AccountState = { error?: string; done?: string };

/** Better Auth checks the role again, and ends all sessions of a blocked account. */
export async function changeAccount(_: AccountState, form: FormData): Promise<AccountState> {
  const admin = await requireAdmin("/review/people");
  const userId = String(form.get("id"));
  const change = form.get("change");
  const assistants = change === "allow_assistants" || change === "stop_assistants";
  // So at least one admin who can sign in always remains.
  if (userId === admin.id && !assistants) return { error: "You cannot change your own account here." };
  const reason = String(form.get("reason") ?? "").trim();
  if (change === "block" && (!reason || reason.length > 500)) {
    return { error: "Write a reason of up to 500 characters." };
  }
  const request = { headers: await headers() };
  let done: string;
  try {
    switch (change) {
      case "make_admin":
        await auth.api.setRole({ ...request, body: { userId, role: "admin" } });
        done = "This person is an admin now.";
        break;
      case "remove_admin":
        await auth.api.setRole({ ...request, body: { userId, role: "user" } });
        done = "This person is no longer an admin.";
        break;
      case "block":
        await auth.api.banUser({ ...request, body: { userId, banReason: reason } });
        done = "This account is blocked and signed out everywhere.";
        break;
      case "unblock":
        await auth.api.unbanUser({ ...request, body: { userId } });
        done = "This person can sign in again.";
        break;
      case "allow_assistants":
        await setAssistants(userId, true);
        done = "This account can connect assistants now.";
        break;
      case "stop_assistants":
        await setAssistants(userId, false);
        done = "This account can no longer use assistants.";
        break;
      default:
        return { error: "Choose what to change." };
    }
  } catch (error) {
    console.error("could not change an account", error);
    return { error: "The change could not be saved. Reload the page and try again." };
  }
  refresh();
  return { done };
}
