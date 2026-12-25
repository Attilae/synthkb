import type { Page } from "@playwright/test";
import { expect, signUp, test } from "./helpers";

/** How much the page jumped while loading. Under 0.1 is good. */
async function layoutShift(page: Page, path: string): Promise<number> {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 }).filter({ visible: true })).toBeVisible();
  // Long enough for the account and the lists to arrive.
  await page.waitForTimeout(500);
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let total = 0;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) total += (entry as unknown as { value: number }).value;
        }).observe({ type: "layout-shift", buffered: true });
        setTimeout(() => resolve(total), 100);
      }),
  );
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("pages do not jump while loading, and the menu closes after a choice", async ({ page }) => {
    for (const path of ["/", "/requests", "/racks", "/racks/new", "/research", "/privacy"]) {
      expect(await layoutShift(page, path), path).toBeLessThan(0.1);
    }

    await page.goto("/");
    const menu = page.getByRole("navigation", { name: "Main" });
    await expect(menu).toBeHidden();
    await page.getByRole("button", { name: "Menu" }).click();
    await menu.getByRole("link", { name: "Requests" }).click();
    await expect(page).toHaveURL("/requests");
    await expect(menu).toBeHidden();

    await page.setViewportSize({ width: 1280, height: 800 });
    await signUp(page);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/", "/requests", "/racks", "/racks/new", "/research", "/upload"]) {
      expect(await layoutShift(page, path), path).toBeLessThan(0.1);
    }
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL("/");
    await expect(menu).toBeHidden();
  });
});

test("an unknown address stays light in dark mode and leads on", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "This page could not be found" })).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await page.getByRole("link", { name: "Browse manuals" }).click();
  await expect(page).toHaveURL("/");
});

test.describe("on a touch screen", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("links on a line of their own are easy to tap", async ({ page }) => {
    for (const [path, names] of [
      ["/sign-in", ["Forgot your password?", "Create account"]],
      ["/?q=nothingiscalledthis", ["Show all", "Request a manual"]],
    ] as const) {
      await page.goto(path);
      for (const name of names) {
        const link = page.getByRole("main").getByRole("link", { name }).filter({ visible: true });
        expect((await link.boundingBox())!.height, name).toBeGreaterThanOrEqual(44);
      }
    }
  });
});
