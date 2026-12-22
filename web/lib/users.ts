import "server-only";

import type { Pool } from "pg";
import { auth } from "./auth";

/** Names by user id. The AI service only knows the ids. */
export async function userNames(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { rows } = await (auth.options.database as Pool).query<{ id: string; name: string }>(
    `SELECT id, name FROM "user" WHERE id = ANY($1)`,
    [ids],
  );
  return new Map(rows.map(({ id, name }) => [id, name]));
}
