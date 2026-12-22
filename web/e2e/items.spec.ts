import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { ai, expect, field, makeAdmin, pdf, signUp, test } from "./helpers";

const admin = { method: "POST", headers: { "Content-Type": "application/json" } };

/** Upload and approve through the AI service; manuals.spec.ts does it with the pages. */
async function publish(name: string, text: string): Promise<number> {
  const uploaded = await ai("user", "/documents?source_url=https://example.com/manual.pdf", {
    method: "POST",
    headers: { "Content-Type": "application/pdf" },
    body: pdf(`${name} ${text}`),
  });
  const { document_id, submission_id } = await uploaded.json();
  const body = JSON.stringify({ new_item: { maker: "E2E", name, kind: "module" } });
  const path = `/submissions/${submission_id}/approve`;
  expect((await ai("admin", path, { ...admin, body })).status).toBe(200);
  return document_id;
}

/** Wait for the worker, which publishes a manual first and reads its specs next. */
async function waitForSpecs(documentId: number, state: string) {
  const read = async () => (await (await ai("admin", `/documents/${documentId}/specs`)).json()).state;
  await expect.poll(read, { timeout: 30_000 }).toBe(state);
}

async function find(page: Page, name: string) {
  await page.goto("/");
  await field(page, "Name or maker").fill(name);
  await page.getByRole("button", { name: "Find" }).click();
  await expect(page).toHaveURL(new RegExp(`q=${name}`));
}

const row = (page: Page, name: string) => page.getByRole("row", { name });

test("specs are public once an admin has checked them", async ({ page, browser }) => {
  const name = `Panel${randomUUID().slice(0, 8)}`;
  const documentId = await publish(name, "Width 20 HP, power 60 mA");
  await waitForSpecs(documentId, "ready");

  // A visitor finds the item, without the unchecked specs.
  const visitor = await (await browser.newContext()).newPage();
  await find(visitor, name);
  await expect(visitor.getByText("1 item")).toBeVisible();
  await visitor.getByRole("link", { name }).click();
  await expect(visitor.getByRole("heading", { name })).toBeVisible();
  await expect(visitor.getByText("An admin has not checked its specs yet.")).toBeVisible();
  await expect(visitor.getByText("20 HP")).toHaveCount(0);
  await expect(visitor.getByRole("link", { name: "Check the specs" })).toHaveCount(0);
  const itemUrl = visitor.url();

  await makeAdmin(await signUp(page));
  await page.goto(itemUrl);
  await page.getByRole("link", { name: "Check the specs" }).click();
  await expect(page.getByRole("heading", { name: `E2E ${name}` })).toBeVisible();
  const width = page.getByRole("textbox", { name: "Width", exact: true });
  await expect(width).toHaveValue("20");
  await width.fill("22");
  await page.getByRole("textbox", { name: "Depth", exact: true }).fill("24,5");
  await page.getByRole("button", { name: "Publish specs" }).click();
  await expect(page.getByText("Give the page for Depth.")).toBeVisible();
  await page.getByRole("textbox", { name: "Page for Depth" }).fill("1");
  await page.getByRole("button", { name: "Add a range" }).click();
  await page.getByRole("textbox", { name: "Name of range 1" }).fill("Rise CV");
  await page.getByRole("textbox", { name: "Lowest voltage of Rise CV" }).fill("-8");
  await page.getByRole("textbox", { name: "Highest voltage of Rise CV" }).fill("8");
  await page.getByRole("textbox", { name: "Page for Rise CV" }).fill("1");
  await page.getByRole("button", { name: "Publish specs" }).click();
  await expect(page).toHaveURL("/review/specs");
  await expect(page.getByRole("navigation", { name: "Manuals" }).getByText(name)).toHaveCount(0);

  await visitor.reload();
  await expect(row(visitor, "Width")).toContainText("22 HP");
  await expect(row(visitor, "Depth")).toContainText("24.5 mm");
  await expect(row(visitor, "Current at +12 V")).toContainText("60 mA");
  await expect(row(visitor, "Current at +5 V")).toContainText("Not in the manual");
  await expect(row(visitor, "Rise CV")).toContainText("±8 V");
  await expect(row(visitor, "Width").getByRole("link", { name: "Page 1" })).toHaveAttribute(
    "href",
    "https://example.com/manual.pdf#page=1",
  );
  await find(visitor, name);
  await expect(visitor.getByRole("listitem").filter({ hasText: name })).toContainText("22 HP");
  await visitor.context().close();
});

test("specs that could not be read can be filled in", async ({ page }) => {
  const name = `Panel${randomUUID().slice(0, 8)}`;
  const documentId = await publish(name, "unreadable");
  await waitForSpecs(documentId, "failed");
  await makeAdmin(await signUp(page));
  await page.goto(`/review/specs?document=${documentId}`);
  await expect(page.getByText("The specs could not be read.")).toBeVisible();
  await page.getByRole("textbox", { name: "Width", exact: true }).fill("8");
  await page.getByRole("textbox", { name: "Page for Width" }).fill("1");
  await page.getByRole("button", { name: "Publish specs" }).click();
  await expect(page).toHaveURL("/review/specs");
  await find(page, name);
  await expect(page.getByRole("listitem").filter({ hasText: name })).toContainText("8 HP");
});

test("visitors get a clear answer for missing items and no access to the checks", async ({
  page,
}) => {
  await page.goto("/items/999999999");
  await expect(page.getByText("This page could not be found")).toBeVisible();
  await page.goto("/?q=nothingiscalledthis");
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await page.goto("/review/specs");
  await expect(page).toHaveURL("/sign-in");
});
