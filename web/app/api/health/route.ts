import { connection } from "next/server";

const required = [
  "AI_SERVICE_URL",
  "AUTH_TOKEN_SECRET",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "DATABASE_URL",
  "EMAIL_FROM",
  "SMTP_URL",
];

/**
 * The host sends no traffic to a new version until this answers 200. It does not
 * check the database or the AI service: the host also restarts what is unhealthy,
 * and restarting this would not bring them back.
 */
export async function GET() {
  await connection();
  const missing = required.filter((name) => !process.env[name]);
  if (missing.length === 0) return new Response("ok");
  console.error(`Not healthy, these settings are missing: ${missing.join(", ")}`);
  return new Response("missing settings", { status: 503 });
}
