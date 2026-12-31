import "server-only";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "./auth";
import { signInPath } from "./next-path";
import { toRole, type Role } from "./roles";

export type CurrentUser = { id: string; name: string; email: string; role: Role; assistants: boolean };

/**
 * Checked against the database on every request, so a role change or ban takes
 * effect at once. Call these below a <Suspense> boundary, and in every page,
 * action and route handler that needs them, not only in a layout.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const { id, name, email, role, assistants } = session.user;
  return { id, name, email, role: toRole(role), assistants: assistants === true };
});

/** Sends visitors to sign in, and then back to this page. */
export async function requireUser(page: string): Promise<CurrentUser> {
  return (await getCurrentUser()) ?? redirect(signInPath(page));
}

export async function requireAdmin(page = "/review"): Promise<CurrentUser> {
  const user = await requireUser(page);
  if (user.role !== "admin") notFound();
  return user;
}
