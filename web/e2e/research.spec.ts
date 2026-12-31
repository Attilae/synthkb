import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { ai, expect, field, publish, signUp, test } from "./helpers";

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name }).filter({ visible: true });

/** A published module that only its manual says the width of. */
async function addModule(): Promise<string> {
  const name = `Wide${randomUUID().slice(0, 8)}`;
  await publish(name, "The panel is 14 HP wide");
  const catalog = async () => (await ai("user", "/catalog")).text();
  await expect.poll(catalog, { timeout: 30_000 }).toContain(name);
  return name;
}

async function ask(page: Page, question: string) {
  await page.goto("/research");
  await field(page, "Your question").fill(question);
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page).toHaveURL(/\/research\/\d+$/);
}

test("the agent asks before it uses an unchecked value", async ({ page, browser }) => {
  const name = await addModule();
  await page.goto("/research");
  await page.getByRole("main").getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/sign-in?next=%2Fresearch");

  await signUp(page);
  const question = `Does ${name} fit in 20 HP?`;
  await ask(page, question);
  // It appears by itself.
  await expect(heading(page, "May this value be used?")).toBeVisible();
  await expect(page.getByRole("figure")).toContainText("“14 HP wide”");
  await expect(page.getByRole("link", { name: "Open page 1 at the maker" })).toHaveAttribute(
    "href",
    "https://example.com/manual.pdf#page=1",
  );
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(page.getByText(`Searched the E2E ${name} manual: How wide is it?`)).toBeVisible();
  const run = page.url();

  // Nobody else can open it.
  const other = await (await browser.newContext()).newPage();
  await signUp(other);
  await other.goto(run);
  await expect(other.getByText("This page could not be found")).toBeVisible();
  await other.context().close();

  // The person can leave, and finds it again.
  await page.goto("/research");
  await expect(page.getByText("Needs you")).toBeVisible();
  await page.getByRole("link", { name: question }).click();
  await field(page, "Width in HP").fill("wide");
  await page.getByText("Use it", { exact: true }).click();
  await page.getByRole("button", { name: "Go on with these" }).click();
  await expect(page.getByText("Write every value as a number")).toBeVisible();
  await expect(field(page, "Width in HP")).toHaveValue("wide");
  await expect(page.getByRole("radio", { name: "Use it", exact: true })).toBeChecked();

  await field(page, "Width in HP").fill("24");
  await page.getByRole("button", { name: "Go on with these" }).click();
  await expect(heading(page, "It does not fit: width")).toBeVisible();
  await expect(page.getByText("24 of 20 HP")).toBeVisible();
  await expect(page.getByText("approved by you")).toBeVisible();

  // It was only used for that question.
  const catalog = await (await ai("user", "/catalog")).json();
  expect(catalog.find((item: { name: string }) => item.name === name).specs ?? null).toBeNull();
});

test("a run that stopped goes on where it was", async ({ page }) => {
  const name = await addModule();
  await signUp(page);
  await ask(page, `I am unlucky, does ${name} fit in 20 HP?`);
  await expect(heading(page, "This stopped partway")).toBeVisible();
  await page.getByRole("button", { name: "Go on" }).click();
  await expect(heading(page, "May this value be used?")).toBeVisible();
  await expect(page.getByText(`Looked for ${name}`)).toHaveCount(1);
  await page.getByText("Don't use it").click();
  await page.getByRole("button", { name: "Go on with these" }).click();
  await expect(heading(page, "Not certain: width")).toBeVisible();
  await expect(page.getByText("Not stated")).toBeVisible();
});

test("what the manuals do not say is looked up on the web", async ({ page }) => {
  await signUp(page);
  const question = `Who designed the panel of ${randomUUID().slice(0, 8)}?`;
  await ask(page, question);
  await expect(heading(page, "Somebody knows")).toBeVisible();
  await expect(page.getByText("This is from the web")).toBeVisible();
  await expect(page.getByRole("figure")).toContainText(question);
  await expect(page.getByRole("link", { name: "Open this page" })).toHaveAttribute(
    "href",
    "https://www.example.com/forum",
  );
  await expect(page.getByText(`Searched the web: ${question}`)).toBeVisible();

  await ask(page, "Who is nowhere to be found?");
  await expect(heading(page, "Nothing we can back up")).toBeVisible();
});
