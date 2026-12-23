import { expect, test } from "./helpers";

test("an unknown address stays light in dark mode and leads on", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "This page could not be found" })).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await page.getByRole("link", { name: "Browse manuals" }).click();
  await expect(page).toHaveURL("/");
});
