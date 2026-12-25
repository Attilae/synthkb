import { randomUUID } from "node:crypto";
import { ai, expect, field, makeAdmin, pdf, publish, signUp, test } from "./helpers";

test("modules are found by what they do", async ({ page }) => {
  const name = `Does${randomUUID().slice(0, 8)}`;
  await publish(name, "Two functions in one panel");
  await expect
    .poll(async () => (await ai("user", "/catalog")).text(), { timeout: 30_000 })
    .toContain(name);
  await makeAdmin(await signUp(page));
  await page.goto(`/?q=${name}`);
  await page.getByRole("link", { name }).click();
  await field(page, "Main function").selectOption("Envelope");
  await field(page, "Second function").selectOption("LFO and modulation");
  await page.getByRole("button", { name: "Save functions" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(page.getByText("Eurorack module, Envelope, LFO and modulation.")).toBeVisible();
  await expect(field(page, "Second function")).toHaveValue("lfo");

  // In any order, and only with both.
  await page.goto(`/?q=${name}`);
  await field(page, "Module function").selectOption("LFO and modulation");
  await field(page, "Second function").selectOption("Envelope");
  await page.getByRole("button", { name: "Find" }).click();
  await expect(page).toHaveURL(/function=lfo&function=envelope/);
  await expect(page.getByRole("link", { name })).toContainText(
    "Module, Envelope, LFO and modulation",
  );
  await page.goto(`/?q=${name}&function=lfo&function=vca`);
  await expect(page.getByText("Nothing matches.")).toBeVisible();
});

test("the review form suggests functions for a module, not for a synth", async ({ page }) => {
  const name = `Fills${randomUUID().slice(0, 8)}`;
  await ai("user", `/documents?file_name=${name}.pdf`, {
    method: "POST",
    headers: { "Content-Type": "application/pdf" },
    body: pdf(`maker: E2E; name: ${name}; kind: module; functions: filter, vca;`),
  });
  await makeAdmin(await signUp(page));
  await page.goto("/review");
  await page.getByRole("link", { name: `${name}.pdf` }).click();
  await expect(field(page, "Main function")).toHaveValue("filter");
  await expect(field(page, "Second function")).toHaveValue("vca");
  await field(page, "Kind").selectOption("Synth");
  await expect(field(page, "Main function")).toHaveCount(0);
  await field(page, "Kind").selectOption("Module");
  await field(page, "Second function").selectOption("None");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/review.png` });
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: `${name}.pdf` })).toHaveCount(0);
  await expect
    .poll(async () => {
      const items: { name: string; functions: string[] }[] = await (
        await ai("user", "/catalog")
      ).json();
      return items.find((item) => item.name === name)?.functions;
    }, { timeout: 30_000 })
    .toEqual(["filter"]);
  if (process.env.SHOTS) {
    await page.goto("/?function=envelope");
    await page.getByRole("heading", { name: "Find your synth" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.SHOTS}/home.png`, fullPage: true });
    await page.goto(`/?q=${name}`);
    await page.getByRole("link", { name }).click();
    await field(page, "Main function").waitFor();
    await page.screenshot({ path: `${process.env.SHOTS}/item.png`, fullPage: true });
  }
});
