import { randomUUID } from "node:crypto";
import { test as base, expect, type Page } from "@playwright/test";
import { Client } from "pg";
import { signAiToken } from "../lib/ai-token";
import { hashToken } from "../lib/invite-plugin";
import type { Role } from "../lib/roles";
import { aiUrl, authTokenSecret, databaseUrl, mailUrl } from "./env";

process.env.AUTH_TOKEN_SECRET = authTokenSecret;

export const password = "correct horse battery";

/**
 * Instead of Cloudflare's script. `window.turnstileFails` makes the check fail, as it
 * would for a bot.
 */
const turnstile = `
  window.turnstile = {
    render(box, options) {
      setTimeout(() => {
        if (window.turnstileFails) return options["error-callback"]("300010");
        const { sitekey, action } = options;
        const hostname = location.hostname;
        options.callback(btoa(JSON.stringify({ sitekey, action, hostname, id: Math.random() })));
      });
      return "widget";
    },
    remove() {},
  };`;

/** Sign-ups are limited per address, so each test comes from its own. */
export const test = base.extend({
  extraHTTPHeaders: async ({}, provide) => {
    const byte = () => 1 + Math.floor(Math.random() * 254);
    await provide({ "X-Forwarded-For": `10.${byte()}.${byte()}.${byte()}` });
  },
  // Nothing here may reach Cloudflare.
  context: async ({ context }, provide) => {
    await context.route("https://challenges.cloudflare.com/**", (route) =>
      route.fulfill({ contentType: "text/javascript", body: turnstile }),
    );
    await provide(context);
  },
});
export { expect };

/** Next.js keeps the previous page hidden in the DOM, so look at visible fields only. */
export function field(page: Page, label: string) {
  return page.getByLabel(label).filter({ visible: true });
}

/** The text of the email with this subject, once it arrives. */
export async function emailTo(address: string, subject: string): Promise<string> {
  const query = new URLSearchParams({ query: `to:"${address}" subject:"${subject}"` });
  let id: string | undefined;
  await expect(async () => {
    const found = await (await fetch(`${mailUrl}/api/v1/search?${query}`)).json();
    id = found.messages[0]?.ID;
    expect(id).toBeTruthy();
  }).toPass({ timeout: 15_000 });
  return (await (await fetch(`${mailUrl}/api/v1/message/${id}`)).json()).Text;
}

export function linkIn(text: string): string {
  return /https?:\/\/\S+/.exec(text)![0];
}

export async function signIn(page: Page, email: string, secret = password) {
  await field(page, "Email").fill(email);
  await field(page, "Password").fill(secret);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function query(sql: string, values: unknown[]) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await client.query(sql, values);
  } finally {
    await client.end();
  }
}

/** Accept an invitation. Leaves the page signed in. */
export async function signUp(page: Page, name = "Test Person") {
  const email = `${randomUUID()}@example.com`;
  const token = randomUUID();
  // accounts.spec.ts sends one from the page.
  await query(
    `INSERT INTO invite (id, email, "tokenHash", "invitedBy", "createdAt", "expiresAt")
     VALUES ($1, $2, $3, 'e2e', now(), now() + interval '1 hour')`,
    [randomUUID(), email, hashToken(token)],
  );
  await page.goto(`/sign-up?invite=${token}`);
  await expect(field(page, "Email")).toHaveValue(email);
  await field(page, "Name").fill(name);
  await field(page, "Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  return email;
}

/** There is no page for this yet; the first admin comes from the command line. */
export async function makeAdmin(email: string) {
  await query(`UPDATE "user" SET role = 'admin' WHERE email = $1`, [email]);
}

/** Call the AI service as the web server would for a user with this role. */
export async function ai(role: Role, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${await signAiToken({ id: `e2e-${role}`, role })}`);
  return fetch(aiUrl + path, { ...init, headers });
}

/** A one-page PDF with this text, and a drawing in PDF commands. */
export function pdf(text: string, drawing = ""): string {
  const stream = `BT /F1 12 Tf 40 150 Td (${text}) Tj ET ${drawing}`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 300] /Contents 4 0 R" +
      " /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let file = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const start = file.length;
  const size = objects.length + 1;
  return (
    `${file}xref\n0 ${size}\n0000000000 65535 f \n${offsets.join("")}` +
    `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
  );
}

const admin = { method: "POST", headers: { "Content-Type": "application/json" } };

/** Upload and approve through the AI service; manuals.spec.ts does it with the pages. */
export async function publish(name: string, text: string, drawing = ""): Promise<number> {
  const uploaded = await ai("user", "/documents?source_url=https://example.com/manual.pdf", {
    method: "POST",
    headers: { "Content-Type": "application/pdf" },
    body: pdf(`${name} ${text}`, drawing),
  });
  const { document_id, submission_id } = await uploaded.json();
  const body = JSON.stringify({ new_item: { maker: "E2E", name, kind: "module" } });
  const path = `/submissions/${submission_id}/approve`;
  expect((await ai("admin", path, { ...admin, body })).status).toBe(200);
  return document_id;
}
