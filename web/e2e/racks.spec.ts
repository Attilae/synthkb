import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { ai, expect, field, publish, signUp, test } from "./helpers";

/** A published module with a checked width. */
async function addModule(text: string, hp: number): Promise<string> {
  const name = `Rack${randomUUID().slice(0, 8)}`;
  const id = await publish(name, text);
  const catalog = async () => (await ai("user", "/catalog")).text();
  await expect.poll(catalog, { timeout: 30_000 }).toContain(name);
  const specs = await ai("admin", `/documents/${id}/specs`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hp: { value: hp, page: 1 }, current_plus_12v_ma: { value: 50, page: 1 } }),
  });
  expect(specs.status).toBe(200);
  return name;
}

async function add(page: Page, name: string) {
  await field(page, "Find a module").fill(name);
  await page.getByRole("button", { name: `Add E2E ${name}` }).click();
}

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name }).filter({ visible: true });

test("a rack is planned without an account, saved, asked about and patched", async ({
  page,
  browser,
}) => {
  const [first, second] = await Promise.all([
    addModule("The Wave output is a slow oscillation", 20),
    addModule("The Tone input changes the brightness", 30),
  ]);
  await page.goto("/racks");
  await page.getByRole("link", { name: "Plan a new rack" }).click();
  await expect(heading(page, "New rack")).toBeVisible();
  await add(page, first);
  await expect(page.getByText("20 HP", { exact: true }).last()).toBeVisible();
  await field(page, "Width in HP").fill("45");
  await field(page, "+12 V").fill("120");
  const result = page.getByRole("region", { name: "Does it fit?" });
  await expect(result.getByText("20 of 45 HP")).toBeVisible();
  await add(page, second);
  await expect(result.getByText("50 of 45 HP")).toBeVisible();
  await expect(result.getByText("Does not fit")).toBeVisible();
  await expect(result.getByText("100 of 120 mA")).toBeVisible();
  // Not stated is not zero.
  await expect(result.getByText("Not known").first()).toBeVisible();
  await field(page, "Width in HP").fill("wide");
  await expect(page.getByText("The width of a row is a whole number")).toBeVisible();
  await field(page, "Width in HP").fill("50");
  await expect(page.getByRole("group", { name: "Rows of the case" })).toContainText(first);
  await expect(page.getByRole("link", { name: "Sign in", exact: true }).last()).toHaveAttribute(
    "href",
    "/sign-in?next=%2Fracks%2Fnew",
  );

  // The plan is still there after signing in.
  await signUp(page);
  await page.goto("/racks/new");
  await expect(page.getByRole("region", { name: "Does it fit?" }).getByText("50 of 50 HP")).toBeVisible();
  await field(page, "Name of the rack").fill("Travel case");
  await page.getByRole("button", { name: "Save rack" }).click();
  await expect(heading(page, "Travel case")).toBeVisible();
  const rack = page.url();

  await page.getByRole("button", { name: "Suggest patches" }).click();
  await expect(heading(page, "Patch ideas")).toBeVisible();
  await expect(page.getByRole("heading", { name: "First steps" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Sends the signal on" })).toContainText(
    "Tone input",
  );
  await page.getByText("Where the manuals name these").click();
  await expect(page.getByRole("link", { name: "Page 1" }).first()).toHaveAttribute(
    "href",
    "https://example.com/manual.pdf#page=1",
  );
  const patches = page.url();

  // Nobody else can open either.
  const other = await (await browser.newContext()).newPage();
  await signUp(other);
  for (const url of [rack, patches]) {
    await other.goto(url);
    await expect(other.getByText("This page could not be found")).toBeVisible();
  }
  await other.context().close();

  await page.getByRole("link", { name: "Back to Travel case" }).click();
  await expect(page.getByRole("link", { name: "First steps" })).toBeVisible();
  await field(page, "Ask about the modules in this rack").fill("What about the brightness?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page).toHaveURL(/\/answers\/\d+$/);
  await expect(page.getByRole("figure")).toContainText(second);

  await page.goto(rack);
  await page.getByRole("button", { name: `One E2E ${first} less` }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await page.reload();
  await expect(page.getByRole("region", { name: "Does it fit?" }).getByText("30 of 50 HP")).toBeVisible();

  await page.getByRole("button", { name: "Delete this rack" }).click();
  await page.getByRole("button", { name: "Delete it" }).click();
  await expect(page).toHaveURL("/racks");
  await expect(page.getByText("Nothing yet. The racks you save appear here.")).toBeVisible();
});
