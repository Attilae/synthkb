import { createHash, randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { webUrl } from "./env";
import { expect, makeAdmin, publish, query, signIn, signUp, test } from "./helpers";

const callback = "http://localhost:5999/callback";
const verifier = "a-long-enough-code-verifier-for-this-test-0123456789";

/** Instead of the public document that a real assistant has, which needs the internet. */
async function assistant(): Promise<string> {
  const id = `e2e-${randomUUID()}`;
  await query(
    `INSERT INTO "oauthClient" (id, "clientId", name, "redirectUris", "tokenEndpointAuthMethod",
       "grantTypes", "responseTypes", "applicationType", scopes, "createdAt", "updatedAt")
     VALUES ($1, $1, 'E2E Assistant', $2, 'none', '["authorization_code","refresh_token"]',
       '["code"]', 'native', '["manuals:read","offline_access"]', now(), now())`,
    [id, JSON.stringify([callback])],
  );
  await query(
    `INSERT INTO "oauthClientResource" (id, "clientId", "resourceId", "createdAt")
     VALUES ($1, $1, $2, now())`,
    [id, `${webUrl}/mcp`],
  );
  return id;
}

const authorize = (client: string) =>
  `/api/auth/oauth2/authorize?${new URLSearchParams({
    response_type: "code",
    client_id: client,
    redirect_uri: callback,
    scope: "manuals:read offline_access",
    resource: `${webUrl}/mcp`,
    state: "e2e",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  })}`;

/** What the assistant gets back after a choice on the consent page. */
async function choose(page: Page, button: string): Promise<URLSearchParams> {
  await page.route(`${callback}*`, (route) => route.fulfill({ body: "back at the assistant" }));
  await page.getByRole("button", { name: button, exact: true }).click();
  await page.waitForURL(`${callback}*`);
  return new URL(page.url()).searchParams;
}

async function tokenFor(client: string, code: string): Promise<string> {
  const response = await fetch(`${webUrl}/api/auth/oauth2/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: client,
      code,
      code_verifier: verifier,
      redirect_uri: callback,
      resource: `${webUrl}/mcp`,
    }),
  });
  expect(response.status).toBe(200);
  return (await response.json()).access_token;
}

const find = (token: string, name: string) =>
  fetch(`${webUrl}/mcp`, {
    method: "POST",
    headers: {
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2025-06-18",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "find_items", arguments: { query: name } },
    }),
  });

async function adminPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext({ baseURL: webUrl })).newPage();
  await makeAdmin(await signUp(page, "Test Admin"));
  return page;
}

test("a tester connects an assistant, which stops when they or an admin say so", async ({
  page,
  browser,
}) => {
  const name = `Tool${randomUUID().slice(0, 8)}`;
  await publish(name, "has a rise knob.");
  const client = await assistant();
  const email = await signUp(page);

  await page.goto(authorize(client));
  await expect(page.getByText("is not one of them yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Allow", exact: true })).toHaveCount(0);

  const admin = await adminPage(browser);
  await admin.goto(`/review/people?q=${email}`);
  const row = admin.getByRole("listitem").filter({ hasText: email });
  await row.getByText("Manage Test Person").click();
  await row.getByRole("button", { name: "Allow assistants" }).click();
  await expect(row.getByText("can connect assistants", { exact: false }).first()).toBeVisible();

  // Signed out, so that signing in has to lead back to what the assistant asked.
  await page.context().clearCookies();
  await page.goto(authorize(client));
  await signIn(page, email);
  await expect(page.getByText("E2E Assistant")).toBeVisible();
  const back = await choose(page, "Allow");
  expect(back.get("state")).toBe("e2e");
  const token = await tokenFor(client, back.get("code")!);

  await expect(async () => {
    const found = await (await find(token, name)).json();
    expect(found.result.structuredContent.result).toMatchObject([{ name }]);
  }).toPass({ timeout: 15_000 });

  await row.getByRole("button", { name: "Stop assistants" }).click();
  await expect(row.getByRole("button", { name: "Allow assistants" })).toBeVisible();
  const stopped = await find(token, name);
  expect(stopped.status).toBe(403);
  expect((await stopped.json()).error.message).toContain("cannot connect assistants");
  await row.getByRole("button", { name: "Allow assistants" }).click();
  await expect(row.getByRole("button", { name: "Stop assistants" })).toBeVisible();
  expect((await find(token, name)).status).toBe(200);

  await query(`DELETE FROM "oauthConsent" WHERE "clientId" = $1`, [client]);
  const disconnected = await find(token, name);
  expect(disconnected.status).toBe(401);
  expect(disconnected.headers.get("www-authenticate")).toContain("resource_metadata=");
  await admin.context().close();
});

test("an admin can test it alone, and saying no gives the assistant nothing", async ({ page }) => {
  const email = await signUp(page, "Test Admin");
  await makeAdmin(email);
  await page.goto(`/review/people?q=${email}`);
  const row = page.getByRole("listitem").filter({ hasText: email });
  await row.getByText("Manage Test Admin").click();
  await expect(row.getByRole("button", { name: "Block" })).toHaveCount(0);
  await row.getByRole("button", { name: "Allow assistants" }).click();
  await expect(row.getByRole("button", { name: "Stop assistants" })).toBeVisible();

  await page.goto(authorize(await assistant()));
  const back = await choose(page, "Don’t allow");
  expect(back.get("error")).toBe("access_denied");
  expect(back.get("code")).toBeNull();
});

test("nobody else gets in", async () => {
  const response = await find("made-up", "Maths");
  expect(response.status).toBe(401);
  expect(response.headers.get("www-authenticate")).toContain("/.well-known/oauth-protected-resource");
});
