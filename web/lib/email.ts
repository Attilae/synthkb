import { createTransport } from "nodemailer";

// Loaded by the Better Auth CLI through lib/auth.ts, so no "server-only" or "@/".

/** The inbox in compose.yml; read it at http://localhost:8025. */
const localSmtpUrl = "smtp://localhost:1025";
const localSender = "Synth KB <hello@synthkb.test>";

function setting(name: string, local: string): string {
  const value = process.env[name];
  if (value) return value;
  if (process.env.NODE_ENV === "production") throw new Error(`${name} is not set`);
  return local;
}

/** Plain text, like the worker's emails in ai/src/synthkb/mail.py. */
export async function sendEmail(message: { to: string; subject: string; text: string }) {
  const url = setting("SMTP_URL", localSmtpUrl);
  const transport = createTransport({
    url,
    // Never send the password over an open connection.
    requireTLS: new URL(url).username !== "",
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 10_000,
  });
  await transport.sendMail({ from: setting("EMAIL_FROM", localSender), ...message });
}
