import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins/admin";
import { Pool } from "pg";
import { localDatabaseUrl } from "./database";

// The Better Auth CLI loads this file, so it must not import "server-only" or
// use the "@/" alias. Pages read the session through lib/session.ts.
export const auth = betterAuth({
  appName: "Synth KB",
  database: new Pool({
    connectionString: process.env.DATABASE_URL || localDatabaseUrl,
  }),
  emailAndPassword: { enabled: true },
  // Counted in Postgres so the limit holds across server instances.
  rateLimit: { storage: "database" },
  plugins: [admin({ defaultRole: "user", adminRoles: ["admin"] })],
});
