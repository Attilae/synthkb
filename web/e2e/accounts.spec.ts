import { expect, field, makeAdmin, password, signUp, test } from "./helpers";

test("a visitor is sent to sign in", async ({ page }) => {
  for (const path of ["/upload", "/review", "/review/specs"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/sign-in");
  }
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("a person signs up, signs out and signs in again", async ({ page }) => {
  const email = await signUp(page, "Robin");
  await expect(page).toHaveURL("/");
  await expect(page.getByText("Robin")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("navigation").getByRole("link", { name: "Sign in" }).click();
  await field(page, "Email").fill(email);
  await field(page, "Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Invalid email or password")).toBeVisible();

  await field(page, "Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Robin")).toBeVisible();
});

test("only admins can review", async ({ page }) => {
  const email = await signUp(page);
  await expect(page.getByRole("link", { name: "Review" })).toHaveCount(0);
  await page.goto("/review");
  await expect(page.getByText("This page could not be found")).toBeVisible();
  await expect(page.getByText("Waiting (")).toHaveCount(0);

  await makeAdmin(email);
  await page.goto("/");
  await page.getByRole("link", { name: "Review" }).click();
  await expect(page.getByRole("heading", { name: "Review uploads" })).toBeVisible();
});
