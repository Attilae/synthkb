import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { emailTo, expect, field, linkIn, makeAdmin, publish, signUp, test } from "./helpers";

const unique = () => `Wish${randomUUID().slice(0, 8)}`;

const row = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ hasText: name, visible: true });

async function request(page: Page, name: string) {
  await page.goto("/requests");
  await field(page, "Maker").fill("E2E");
  await field(page, "Name").fill(name);
  await page.getByRole("button", { name: "Request it" }).click();
}

test("a requested manual collects votes and is linked once it is published", async ({
  page,
  browser,
}) => {
  const name = unique();
  await page.goto("/requests");
  await expect(page.getByText("to request a manual or vote.")).toBeVisible();
  const email = await signUp(page);
  await request(page, name);
  await expect(page.getByText(`Requested: E2E ${name}.`)).toBeVisible();
  const mine = row(page, name).getByRole("button", { name: "Vote for" });
  await expect(mine).toHaveAttribute("aria-pressed", "true");
  await mine.click();
  await expect(mine).toContainText("0Vote");
  await mine.click();
  await expect(mine).toContainText("1Voted");

  // Typed another way, it is the same request.
  const other = await (await browser.newContext()).newPage();
  await signUp(other);
  await request(other, name.toUpperCase().replace("WISH", "wish-"));
  await expect(other.getByText("so we added your vote")).toBeVisible();
  await expect(row(other, name).getByRole("button", { name: "Vote for" })).toContainText("2");
  await other.context().close();

  await publish(name, "Now we have it");
  const link = row(page, name).getByRole("link", { name: "Published, open it" });
  await expect(async () => {
    await page.goto("/requests");
    await expect(link).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 30_000 });
  await expect(row(page, name)).toContainText("You voted for it.");
  await page.goto(linkIn(await emailTo(email, `The E2E ${name} manual is here`)));
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await request(page, name);
  await expect(page.getByText(`We already have a manual for E2E ${name}.`)).toBeVisible();
  await page.getByRole("link", { name: "Open its page" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
});

test("an admin accepts, merges and declines requests", async ({ page }) => {
  const [first, second] = [unique(), unique()];
  await page.goto("/review/requests");
  await expect(page).toHaveURL("/sign-in?next=%2Freview%2Frequests");
  await makeAdmin(await signUp(page));
  await request(page, first);
  await expect(page.getByText(`Requested: E2E ${first}.`)).toBeVisible();
  await request(page, second);
  await expect(page.getByText(`Requested: E2E ${second}.`)).toBeVisible();

  const open = async (name: string) => {
    await page.goto("/review/requests");
    await page.getByRole("navigation", { name: "Requests" }).getByText(name).click();
    await expect(page.getByRole("heading", { name: `E2E ${name}` })).toBeVisible();
  };
  await open(first);
  await page.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(page.getByRole("button", { name: "Accept", exact: true })).toHaveCount(0);

  await open(second);
  await page.getByRole("button", { name: "Merge" }).click();
  await expect(page.getByText("Choose a request first.")).toBeVisible();
  await field(page, "Same as another request").selectOption(`E2E ${first}`);
  await page.getByRole("button", { name: "Merge" }).click();
  await expect(page.getByRole("heading", { name: `E2E ${second}` })).toHaveCount(0);

  await open(first);
  await field(page, "Why are you declining it?").fill("Not a synth");
  await page.getByRole("button", { name: "Decline" }).click();
  // Where saving a decision leads. Leaving earlier would cancel it.
  await expect(page).toHaveURL("/review/requests");
  await page.goto("/requests");
  await expect(row(page, first)).toContainText("Declined: Not a synth");
  await expect(row(page, second)).toHaveCount(0);
  // The merged name leads to the declined one.
  await request(page, second);
  await expect(page.getByText("An admin declined this request: Not a synth")).toBeVisible();
  await expect(field(page, "Name")).toHaveValue(second);
});
