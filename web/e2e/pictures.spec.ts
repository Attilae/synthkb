import { randomUUID } from "node:crypto";
import { ai, expect, field, makeAdmin, pdf, signUp, test } from "./helpers";

const lines = Array.from({ length: 11 }, (_, n) => `65 ${100 + n * 12} 50 6 re f`).join(" ");
const panel = `1 0 0 rg 60 90 60 150 re f 0 g ${lines}`;

test("an admin picks the picture of a module from its manual", async ({ page }) => {
  const name = `Seen${randomUUID().slice(0, 8)}`;
  await ai("user", `/documents?file_name=${name}.pdf`, {
    method: "POST",
    headers: { "Content-Type": "application/pdf" },
    body: pdf(`maker: E2E; name: ${name}; kind: module;`, panel),
  });
  await makeAdmin(await signUp(page));
  await page.goto("/review");
  await page.getByRole("link", { name: `${name}.pdf` }).click();
  await expect(field(page, "Name")).toHaveValue(name);
  const suggestion = page.getByRole("radio", { name: "Picture 1, from page 1" });
  await expect(suggestion).not.toBeChecked();
  await suggestion.check();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: `${name}.pdf` })).toHaveCount(0);
  await expect
    .poll(async () => (await ai("user", "/catalog")).text(), { timeout: 30_000 })
    .toContain(name);

  await page.goto(`/?q=${name}`);
  const card = page.getByRole("link", { name });
  const loaded = () =>
    card.locator("img").evaluate((image: HTMLImageElement) => image.naturalHeight);
  await expect.poll(loaded).toBeGreaterThan(800);

  await card.click();
  await expect(page.getByText("From the E2E manual")).toBeVisible();
  await page.getByRole("button", { name: "Change the picture" }).click();
  await page.getByRole("radio", { name: "No picture" }).check();
  await page.getByRole("button", { name: "Save picture" }).click();
  await expect(page.getByRole("button", { name: "Choose a picture" })).toBeVisible();
  await expect(page.getByText("From the E2E manual")).toHaveCount(0);
  await page.goto(`/?q=${name}`);
  await expect(card.locator("svg")).toBeVisible();
});
