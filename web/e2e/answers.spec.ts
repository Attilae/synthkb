import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { openWebUrl } from "./env";
import {
  ai,
  emailTo,
  expect,
  field,
  linkIn,
  password,
  publish,
  query,
  signIn,
  signUp,
  test,
} from "./helpers";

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
  await expect(page).toHaveURL("/sign-in?next=%2Fanswers%2F1");
});

const press = (page: Page) =>
  page.getByRole("button", { name: "Ask", exact: true }).filter({ visible: true }).click();

test("a visitor asks three questions, and keeps the fourth while creating an account", async ({
  page,
}) => {
  const name = `Free${randomUUID().slice(0, 8)}`;
  await publish(name, "The oscillate button repeats the envelope");
  const catalog = async () => (await ai("user", "/catalog")).text();
  await expect.poll(catalog, { timeout: 30_000 }).toContain(name);

  await page.goto(openWebUrl);
  await expect(page.getByText("Ask 3 a day without an account.")).toBeVisible();
  for (const left of [
    "You can ask 2 more today without an account.",
    "You can ask 1 more today without an account.",
    "That was your last question today without an account.",
  ]) {
    await question(page).fill(`Does ${name} oscillate?`);
    await press(page);
    await expect(page.getByText(left).filter({ visible: true })).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "Here it is" })).toBeVisible();
  await page.getByRole("button", { name: "Yes" }).click();
  await expect(page.getByText("Thanks, saved.")).toBeVisible();
  const answer = page.url();

  const fourth = `Where is the oscillate button of ${name}?`;
  await question(page).fill(fourth);
  await press(page);
  const alert = page.getByRole("alert").filter({ hasText: "You have asked 3 questions" });
  await expect(alert).toBeVisible();
  await expect(question(page)).toHaveValue(fourth);

  const email = `${randomUUID()}@example.com`;
  await alert.getByRole("link", { name: "Create an account" }).click();
  await field(page, "Name").fill("Robin");
  await field(page, "Email").fill(email);
  await field(page, "Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  const message = await emailTo(email, "Confirm your email");
  expect(message).not.toContain("oscillate");

  // The link opens in a new tab.
  const tab = await page.context().newPage();
  await tab.goto(linkIn(message));
  await signIn(tab, email);
  // The answers from before the account still open, and nothing is sent by itself.
  await expect(tab).toHaveURL(answer);
  await expect(tab.getByRole("heading", { name: "Here it is" })).toBeVisible();
  await expect(question(tab)).toHaveValue(fourth);
  await press(tab);
  await expect(tab).not.toHaveURL(answer);
  await expect(tab.getByRole("heading", { name: "Here it is" })).toBeVisible();
  await expect(tab.getByText("without an account").filter({ visible: true })).toHaveCount(0);
});

test("a question without a passed check costs nothing", async ({ page }) => {
  let sent = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.headers()["next-action"]) sent++;
  });
  await page.addInitScript("window.turnstileFails = true");
  await page.goto(openWebUrl);
  await question(page).fill("Does it oscillate?");
  await press(page);
  await expect(page.getByText("We could not check that you are not a bot.")).toBeVisible();
  await expect(question(page)).toHaveValue("Does it oscillate?");
  expect(sent).toBe(0);
  expect((await page.context().cookies()).map(({ name }) => name)).not.toContain("visitor");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a quote opens below its statement, and a pending answer appears by itself", async ({
    page,
  }) => {
    const name = `Tapped${randomUUID().slice(0, 8)}`;
    await publish(name, "The oscillate button repeats the envelope");
    const catalog = async () => (await ai("user", "/catalog")).text();
    await expect.poll(catalog, { timeout: 30_000 }).toContain(name);
    await page.goto(openWebUrl);
    await question(page).fill(`Does ${name} oscillate?`);
    await press(page);
    await expect(page.getByRole("heading", { name: "Here it is" })).toBeVisible();
    const id = Number(page.url().split("/").at(-1));

    // The fake model makes one statement; checking needs several.
    await query(
      `UPDATE answers SET status = 'pending', title = NULL, created_at = now(), points = (
         SELECT jsonb_agg(points->0 || jsonb_build_object('text', 'Statement ' || n || repeat(' and more', 20)))
         FROM generate_series(1, 6) n
       ) WHERE id = $1`,
      [id],
    );
    await page.reload();
    await expect(page.getByText("The answer appears here by itself.")).toBeVisible();
    await question(page).fill("Something else");
    await query("UPDATE answers SET status = 'answered', title = 'Here it is' WHERE id = $1", [id]);
    await expect(page.getByRole("heading", { name: "Here it is" })).toBeVisible();
    await expect(question(page)).toHaveValue("Something else");

    const buttons = page.getByRole("button", { name: "Show the quote from page 1" });
    await expect(buttons).toHaveCount(6);
    const fifth = buttons.nth(4);
    await fifth.scrollIntoViewIfNeeded();
    const before = (await fifth.boundingBox())!;
    expect(before.height).toBeGreaterThanOrEqual(44);
    await fifth.tap();
    await expect(page.getByRole("figure")).toHaveCount(1);
    await expect(page.getByRole("figure").getByRole("blockquote")).toBeInViewport();
    const after = (await fifth.boundingBox())!;
    expect(Math.abs(after.y - before.y)).toBeLessThan(2);
    const quote = (await page.getByRole("figure").boundingBox())!;
    expect(quote.y - after.y).toBeLessThan(100);
  });
});
