import { expect, makeAdmin, query, signUp, test } from "./helpers";

test("an admin sees what the models cost and how many questions were asked", async ({ page }) => {
  // One of each, so that both charts have something to show.
  await query("INSERT INTO expenses (kind, cost) VALUES ('specs', 0.0123)", []);
  await query(
    `INSERT INTO answers (user_id, question, status, model, cost, latency_ms)
     VALUES ('e2e-usage', 'A private question', 'not_found', 'e2e/usage-model', 0.0004, 1200)`,
    [],
  );

  const email = await signUp(page);
  await page.goto("/review/usage");
  await expect(page.getByRole("heading", { name: "Costs and usage" })).toBeHidden();

  await makeAdmin(email);
  await page.goto("/review");
  await page.getByRole("link", { name: "Usage", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Costs and usage" })).toBeVisible();
  await expect(page.getByRole("row", { name: /^e2e\/usage-model \d+ 1\.2 s \$0\.0004$/ })).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("A private question");

  await page.getByRole("link", { name: "7 days" }).click();
  await expect(page).toHaveURL("/review/usage?days=7");
  const costs = page.getByRole("region", { name: "Cost per day" });
  await costs.getByText("Show as a table").click();
  await expect(costs.getByRole("row")).toHaveCount(8);

  const chart = costs.getByRole("group", { name: "Cost per day, chart" });
  await chart.focus();
  await chart.press("End");
  await expect(chart).toContainText("(so far)");
  await chart.press("ArrowLeft");
  await expect(chart).not.toContainText("(so far)");
});
