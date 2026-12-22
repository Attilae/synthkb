import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { ai, expect, field, publish, signUp, test } from "./helpers";

const question = (page: Page) =>
  page.getByRole("textbox", { name: "Your question" }).filter({ visible: true });

test("a signed-in user gets a quoted answer, and a clear no when there is none", async ({
  page,
  browser,
}) => {
  const name = `Asked${randomUUID().slice(0, 8)}`;
  await publish(name, "The oscillate button repeats the envelope");
  const catalog = async () => (await ai("user", "/catalog")).text();
  await expect.poll(catalog, { timeout: 30_000 }).toContain(name);

  // Visitors can look but not ask.
  await page.goto("/");
  await expect(question(page)).toBeDisabled();
  await expect(page.getByText("to ask. Browsing is open to everyone.")).toBeVisible();

  await signUp(page);
  await page.goto("/");
  await question(page).fill(`Does ${name} oscillate?`);
  await page.getByRole("button", { name: "Ask" }).click();
  await expect(page.getByRole("heading", { name: "Here it is" })).toBeVisible();
  await expect(question(page)).toHaveValue(`Does ${name} oscillate?`);
  await expect(page.getByRole("figure")).toContainText("The oscillate button repeats");
  await expect(page.getByRole("link", { name: "Open page 1 at the maker" })).toHaveAttribute(
    "href",
    "https://example.com/manual.pdf#page=1",
  );
  await page.getByRole("button", { name: "Yes" }).click();
  await expect(page.getByText("Thanks, saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Yes" })).toHaveAttribute("aria-pressed", "true");

  // Someone else cannot open it.
  const other = await (await browser.newContext()).newPage();
  await signUp(other);
  await other.goto(page.url());
  await expect(other.getByText("This page could not be found")).toBeVisible();
  await other.context().close();

  await page.getByRole("link", { name: `E2E ${name}` }).click();
  await field(page, `Ask about ${name}`).fill("Is there bluetooth?");
  await page.getByRole("button", { name: "Ask" }).filter({ visible: true }).click();
  await expect(page.getByRole("heading", { name: "The manuals don't say" })).toBeVisible();
  await expect(page.getByRole("link", { name: `E2E ${name}` })).toBeVisible();
});

test("a visitor cannot open an answer", async ({ page }) => {
  await page.goto("/answers/1");
  await expect(page).toHaveURL("/sign-in");
});
