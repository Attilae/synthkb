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

/** For calls without a session. Blocking someone or deleting the account ends these too. */
export async function isActive(id: string): Promise<boolean> {
  const { rowCount } = await (auth.options.database as Pool).query(
    `SELECT FROM "user" WHERE id = $1 AND "emailVerified"
       AND NOT coalesce(banned AND ("banExpires" IS NULL OR "banExpires" > now()), false)`,
    [id],
  );
  return rowCount === 1;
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
