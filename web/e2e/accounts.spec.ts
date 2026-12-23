import { openWebUrl } from "./env";
import {
  emailTo,
  expect,
  field,
  linkIn,
  makeAdmin,
  password,
  signIn,
  signUp,
  test,
} from "./helpers";

test("a visitor is sent to sign in", async ({ page }) => {
  for (const path of ["/upload", "/review", "/review/specs"]) {
    await page.goto(path);
    await expect(page).toHaveURL(`/sign-in?next=${encodeURIComponent(path)}`);
  }
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("a person signs up, signs out and signs in again", async ({ page }) => {
  const email = await signUp(page, "Robin");
  await expect(page).toHaveURL("/");
  await expect(page.getByText("Robin")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("navigation").getByRole("link", { name: "Sign in" }).click();
  await signIn(page, email, "not the password");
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

test("an admin invites someone, and nobody else can sign up", async ({ page, browser }) => {
  await makeAdmin(await signUp(page));
  await page.goto("/review/people");
  const invite = async (address: string) => {
    await field(page, "Email address").fill(address);
    await page.getByRole("button", { name: "Send invitation" }).click();
  };
  const email = `${crypto.randomUUID()}@example.com`;
  await invite(email);
  await expect(page.getByText(`Invitation sent to ${email}.`)).toBeVisible();
  const row = page.getByRole("listitem").filter({ hasText: email });
  await expect(row).toContainText("works until");

  const guest = await (await browser.newContext()).newPage();
  await guest.goto("/sign-up");
  await expect(guest.getByRole("heading", { name: "Synth KB is invite-only" })).toBeVisible();
  const link = linkIn(await emailTo(email, "Your invitation"));
  await guest.goto(link);
  await expect(field(guest, "Email")).toHaveValue(email);
  await field(guest, "Name").fill("Kim");
  await field(guest, "Password").fill(password);
  await guest.getByRole("button", { name: "Create account" }).click();
  await expect(guest.getByText("Kim")).toBeVisible();
  await guest.goto(link);
  await expect(guest.getByRole("heading", { name: "does not work" })).toBeVisible();
  await guest.context().close();

  await page.reload();
  await expect(row).toHaveCount(0);
  await invite(email);
  await expect(page.getByText(`${email} already has an account.`)).toBeVisible();
  const other = `${crypto.randomUUID()}@example.com`;
  await invite(other);
  await page.getByRole("button", { name: `Cancel the invitation for ${other}` }).click();
  await expect(page.getByRole("listitem").filter({ hasText: other })).toHaveCount(0);
  await page.goto(linkIn(await emailTo(other, "Your invitation")));
  await expect(page.getByRole("heading", { name: "does not work" })).toBeVisible();
});

test("an address must be confirmed before signing in", async ({ page }) => {
  const email = `${crypto.randomUUID()}@example.com`;
  const create = async () => {
    await page.goto(`${openWebUrl}/sign-up`);
    await field(page, "Name").fill("Robin");
    await field(page, "Email").fill(email);
    await field(page, "Password").fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  };
  await create();
  const link = linkIn(await emailTo(email, "Confirm your email"));
  await page.goto(`${openWebUrl}/sign-in`);
  await signIn(page, email);
  await expect(page.getByText("Confirm your email address first.")).toBeVisible();

  // The page says the same for an address that has an account; its owner is told.
  await create();
  expect(await emailTo(email, "You already have")).toContain("/forgot-password");

  const wrong = "/api/auth/verify-email?token=wrong&callbackURL=/sign-in?confirmed=1";
  await page.goto(openWebUrl + wrong);
  await expect(page.getByText("That link has expired.")).toBeVisible();
  await page.goto(link);
  await expect(page.getByText("Your email address is confirmed.")).toBeVisible();
  await signIn(page, email);
  await expect(page.getByText("Robin")).toBeVisible();
});

test("signing in leads back, but never to another site", async ({ page }) => {
  const email = await signUp(page);
  const signOut = async () => {
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  };
  await signOut();
  await page.goto("/upload");
  await signIn(page, email);
  await expect(page).toHaveURL("/upload");

  await signOut();
  await page.goto("/sign-in?next=//example.com");
  await signIn(page, email);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(page).toHaveURL("/");
});

test("a bot cannot create an account", async ({ page }) => {
  await page.addInitScript("window.turnstileFails = true");
  await page.goto(`${openWebUrl}/sign-up`);
  await field(page, "Name").fill("Robin");
  await field(page, "Email").fill(`${crypto.randomUUID()}@example.com`);
  await field(page, "Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("We could not check that you are not a bot.")).toBeVisible();

  const response = await page.request.post(`${openWebUrl}/api/auth/sign-up/email`, {
    headers: { Origin: openWebUrl },
    data: { name: "Robin", email: `${crypto.randomUUID()}@example.com`, password },
  });
  expect(response.status()).toBe(403);
  expect((await response.json()).code).toBe("NOT_HUMAN");
});

test("a forgotten password is replaced, and other sessions end", async ({ page, browser }) => {
  const email = await signUp(page);
  const other = await (await browser.newContext()).newPage();
  await other.goto("/sign-in");
  await other.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(other.getByRole("heading", { name: "Forgot your password?" })).toBeVisible();
  await field(other, "Email").fill(email);
  await other.getByRole("button", { name: "Send the link" }).click();
  await expect(other.getByText("If " + email)).toBeVisible();

  const link = linkIn(await emailTo(email, "Choose a new"));
  await other.goto(link);
  await field(other, "Password").fill("a different password");
  await other.getByRole("button", { name: "Save password" }).click();
  await expect(other.getByText("Your new password is saved.")).toBeVisible();
  await signIn(other, email, "a different password");
  await expect(other.getByRole("button", { name: "Sign out" })).toBeVisible();

  await page.goto("/upload");
  await expect(page).toHaveURL("/sign-in?next=%2Fupload");
  await signIn(page, email);
  await expect(page.getByText("Invalid email or password")).toBeVisible();
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "This link does not work" })).toBeVisible();
  await other.context().close();
});
