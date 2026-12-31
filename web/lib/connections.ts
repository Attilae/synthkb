import "server-only";

import type { Pool } from "pg";
import { auth } from "./auth";

/** An assistant that someone allowed on /consent. */
export type Connection = { clientId: string; name: string | null; since: Date };

const pool = () => auth.options.database as Pool;

/** Newest first. */
export async function listConnections(userId: string): Promise<Connection[]> {
  const { rows } = await pool().query<Connection>(
    `SELECT consent."clientId", client.name, min(consent."createdAt") AS since
     FROM "oauthConsent" consent JOIN "oauthClient" client USING ("clientId")
     WHERE consent."userId" = $1
     GROUP BY consent."clientId", client.name ORDER BY since DESC, "clientId"`,
    [userId],
  );
  return rows;
}

/**
 * Without the consent, /mcp refuses the app at once. Better Auth would keep its tokens,
 * which would then work again after a new consent, so delete those too.
 */
export async function disconnect(userId: string, clientId: string): Promise<void> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    for (const table of ["oauthConsent", "oauthAccessToken", "oauthRefreshToken"]) {
      await client.query(`DELETE FROM "${table}" WHERE "userId" = $1 AND "clientId" = $2`, [
        userId,
        clientId,
      ]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
