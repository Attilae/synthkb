import "server-only";

import type { Pool } from "pg";
import { auth } from "./auth";
import { toRole, type Role } from "./roles";

/** Names by user id. The AI service only knows the ids. */
export async function userNames(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { rows } = await (auth.options.database as Pool).query<{ id: string; name: string }>(
    `SELECT id, name FROM "user" WHERE id = ANY($1)`,
    [ids],
  );
  return new Map(rows.map(({ id, name }) => [id, name]));
}

export type AssistantAccess = "allowed" | "blocked" | "not_a_tester" | "disconnected";

/**
 * Whether this app may still act for this person. Its token lives for an hour, so every
 * call asks the database.
 */
export async function assistantAccess(userId: string, clientId: string): Promise<AssistantAccess> {
  const { rows } = await (auth.options.database as Pool).query<{
    active: boolean;
    tester: boolean;
    consented: boolean;
  }>(
    `SELECT "emailVerified" AND NOT coalesce(banned AND ("banExpires" IS NULL OR "banExpires" > now()), false) AS active,
       coalesce(assistants, false) AS tester,
       EXISTS (SELECT FROM "oauthConsent" WHERE "userId" = "user".id AND "clientId" = $2) AS consented
     FROM "user" WHERE id = $1`,
    [userId, clientId],
  );
  if (!rows[0]?.active) return "blocked";
  if (!rows[0].tester) return "not_a_tester";
  return rows[0].consented ? "allowed" : "disconnected";
}

/** Whether someone may connect assistants. Turning it off stops connected ones at once. */
export async function setAssistants(userId: string, allowed: boolean): Promise<void> {
  const { rowCount } = await (auth.options.database as Pool).query(
    `UPDATE "user" SET assistants = $2, "updatedAt" = now() WHERE id = $1`,
    [userId, allowed],
  );
  if (rowCount !== 1) throw new Error("there is no such account");
}

export type Account = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  createdAt: Date;
  role: Role;
  blocked: boolean;
  blockReason: string | null;
  /** May connect assistants. */
  assistants: boolean;
};

export const ACCOUNTS_PER_PAGE = 50;

/**
 * Newest first. Not the listUsers of Better Auth, which looks in either the name or
 * the email, and returns an empty list when the database fails.
 */
export async function listAccounts(
  search = "",
  page = 1,
): Promise<{ accounts: Account[]; total: number }> {
  const pool = auth.options.database as Pool;
  // strpos, so that % and _ are ordinary characters.
  const matches = `FROM "user" WHERE strpos(lower(name), lower($1)) > 0
    OR strpos(lower(email), lower($1)) > 0`;
  const [{ rows }, count] = await Promise.all([
    pool.query<Omit<Account, "role"> & { role: string | null }>(
      `SELECT id, name, email, "emailVerified", "createdAt", role, "banReason" AS "blockReason",
         coalesce(assistants, false) AS assistants,
         coalesce(banned AND ("banExpires" IS NULL OR "banExpires" > now()), false) AS blocked
       ${matches} ORDER BY "createdAt" DESC, id LIMIT $2 OFFSET $3`,
      [search, ACCOUNTS_PER_PAGE, (page - 1) * ACCOUNTS_PER_PAGE],
    ),
    pool.query<{ total: number }>(`SELECT count(*)::int AS total ${matches}`, [search]),
  ]);
  return {
    accounts: rows.map((row) => ({ ...row, role: toRole(row.role) })),
    total: count.rows[0].total,
  };
}
