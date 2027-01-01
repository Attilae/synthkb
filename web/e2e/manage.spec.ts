import { randomUUID } from "node:crypto";
import { ai, expect, field, makeAdmin, publish, signUp, test } from "./helpers";

const lines = Array.from({ length: 11 }, (_, n) => `65 ${100 + n * 12} 50 6 re f`).join(" ");
const panel = `1 0 0 rg 60 90 60 150 re f 0 g ${lines}`;
const unique = () => `Managed${randomUUID().slice(0, 8)}`;

async function publishedItem(name: string) {
  let id = 0;
  await expect(async () => {
    const items: { id: number; name: string }[] = await (await ai("user", "/catalog")).json();
    id = items.find((item) => item.name === name)?.id ?? 0;
    expect(id).toBeGreaterThan(0);
  }).toPass({ timeout: 30_000 });
  return id;
}

test("an admin corrects, illustrates, splits and deletes a published manual", async ({ page }) => {
  const [name, other] = [unique(), unique()];
  const words = Array.from({ length: 150 }, (_, n) => `word${n}`).join(" ");
  const documentId = await publish(name, words, panel);
  await publish(other, "another manual");
  const [itemId, otherId] = [await publishedItem(name), await publishedItem(other)];

  await makeAdmin(await signUp(page));
  await page.goto(`/items/${itemId}`);
  await expect(page.getByText(`From the E2E manual`)).toHaveCount(0);
  await page.getByRole("link", { name: "Manage this manual" }).click();
  await expect(page.getByRole("heading", { name: `E2E ${name}` })).toBeVisible();

  await page.getByRole("button", { name: "Choose a picture" }).click();
  await page.getByRole("radio", { name: "Picture 1, from page 1" }).check();
  await page.getByRole("button", { name: "Save picture" }).click();
  await expect(page.getByText("This item has a picture.")).toBeVisible();

  // A refused form keeps what was typed.
  await field(page, "Revision").fill("v2");
  await field(page, "Language").selectOption("de");
  await field(page, "Link to the source").fill("https://");
  await page.getByRole("button", { name: "Save details" }).click();
  await field(page, "Link to the source").fill("https://example.com/v2.pdf");
  await expect(field(page, "Revision")).toHaveValue("v2");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(field(page, "Language")).toHaveValue("de");

  await expect(page.getByText("Search finds 1 passage")).toBeVisible();
  await field(page, "Longest passage").fill("300");
  await page.getByRole("button", { name: "Split again" }).click();
  await expect(page.getByText("the overlap must be from 0 to 75")).toBeVisible();
  await expect(field(page, "Longest passage")).toHaveValue("300");
  await field(page, "Overlap").fill("0");
  await page.getByRole("button", { name: "Split again" }).click();
  // The page follows the worker by itself.
  await expect(page.getByText(/Search finds [3-9] passages/)).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(field(page, "Longest passage")).toHaveValue("300");

  await field(page, "Item").selectOption(`E2E ${other}`);
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("heading", { name: `E2E ${other}` })).toBeVisible();
  await page.goto(`/items/${otherId}`);
  await expect(page.getByText("From the E2E manual")).toBeVisible();
  await expect(page.getByText("v2, German")).toBeVisible();

  await page.goto(`/review/manuals/${documentId}`);
  await page.getByRole("button", { name: "Delete this manual" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Delete this manual" }).click();
  await page.getByRole("button", { name: "Delete for good" }).click();
  await expect(page).toHaveURL("/review?status=approved");
  expect((await ai("admin", `/documents/${documentId}/file`)).status).toBe(404);
  await page.goto(`/items/${otherId}`);
  await expect(page.getByText("From the E2E manual")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Manage this manual" })).toHaveCount(1);
});

test("only admins can manage a manual", async ({ page }) => {
  const documentId = await publish(unique(), "private");
  await signUp(page);
  await page.goto(`/review/manuals/${documentId}`);
  await expect(page.getByRole("heading", { name: "Manage manual" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete this manual" })).toHaveCount(0);
  expect((await ai("user", `/documents/${documentId}`, { method: "DELETE" })).status).toBe(403);
});
