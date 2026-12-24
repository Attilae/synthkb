import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { ai, expect, field, makeAdmin, pdf, publish, query, signUp, test } from "./helpers";

/** Wait for the worker, which publishes a manual first and reads its specs next. */
async function waitForSpecs(documentId: number, state: string) {
  const read = async () => (await (await ai("admin", `/documents/${documentId}/specs`)).json()).state;
  await expect.poll(read, { timeout: 30_000 }).toBe(state);
}

async function find(page: Page, name: string) {
  await page.goto("/");
  await field(page, "Name or maker").fill(name);
  await page.getByRole("button", { name: "Find" }).click();
  await expect(page).toHaveURL(new RegExp(`q=${name}`));
}

/** The head of a page as a chat app reads it for a link preview, or as a search engine. */
async function preview(url: string, agent = "Slackbot-LinkExpanding 1.0") {
  const response = await fetch(url, { headers: { "User-Agent": agent } });
  return (await response.text()).split("</head>")[0];
}

const row = (page: Page, name: string) => page.getByRole("row", { name });

test("specs are public once an admin has checked them", async ({ page, browser }) => {
  const name = `Panel${randomUUID().slice(0, 8)}`;
  const documentId = await publish(name, "Width 20 HP, power 60 mA");
  await waitForSpecs(documentId, "ready");

  // A visitor finds the item, without the unchecked specs.
  const visitor = await (await browser.newContext()).newPage();
  await find(visitor, name);
  await expect(visitor.getByText("1 item")).toBeVisible();
  await visitor.getByRole("link", { name }).click();
  await expect(visitor.getByRole("heading", { name })).toBeVisible();
  await expect(visitor.getByText("An admin has not checked its specs yet.")).toBeVisible();
  await expect(visitor.getByText("20 HP")).toHaveCount(0);
  await expect(visitor.getByRole("link", { name: "Check the specs" })).toHaveCount(0);
  const itemUrl = visitor.url();
  const plain = await preview(itemUrl);
  expect(plain).toContain(`E2E ${name}, a Eurorack module. Ask its manual`);
  expect(plain).not.toContain("20 HP");

  await makeAdmin(await signUp(page));
  await page.goto(itemUrl);
  await page.getByRole("link", { name: "Check the specs" }).click();
  await expect(page.getByRole("heading", { name: `E2E ${name}` })).toBeVisible();
  const width = page.getByRole("textbox", { name: "Width", exact: true });
  await expect(width).toHaveValue("20");
  await width.fill("22");
  await page.getByRole("textbox", { name: "Depth", exact: true }).fill("24,5");
  await page.getByRole("button", { name: "Publish specs" }).click();
  await expect(page.getByText("Give the page for Depth.")).toBeVisible();
  await page.getByRole("textbox", { name: "Page for Depth" }).fill("1");
  await page.getByRole("button", { name: "Add a range" }).click();
  await page.getByRole("textbox", { name: "Name of range 1" }).fill("Rise CV");
  await page.getByRole("textbox", { name: "Lowest voltage of Rise CV" }).fill("-8");
  await page.getByRole("textbox", { name: "Highest voltage of Rise CV" }).fill("8");
  await page.getByRole("textbox", { name: "Page for Rise CV" }).fill("1");
  await page.getByRole("button", { name: "Publish specs" }).click();
  await expect(page).toHaveURL("/review/specs");
  await expect(page.getByRole("navigation", { name: "Manuals" }).getByText(name)).toHaveCount(0);

  await visitor.reload();
  await expect(row(visitor, "Width")).toContainText("22 HP");
  await expect(row(visitor, "Depth")).toContainText("24.5 mm");
  await expect(row(visitor, "Current at +12 V")).toContainText("60 mA");
  await expect(row(visitor, "Current at +5 V")).toContainText("Not in the manual");
  await expect(row(visitor, "Rise CV")).toContainText("±8 V");
  await expect(row(visitor, "Width").getByRole("link", { name: "Page 1" })).toHaveAttribute(
    "href",
    "https://example.com/manual.pdf#page=1",
  );
  await expect(visitor.getByText("22\u00a0HP wide")).toBeVisible();
  const shared = await preview(itemUrl);
  expect(shared).toContain(`<meta property="og:title" content="E2E ${name}"`);
  expect(shared).toContain(`E2E ${name}, a Eurorack module, 22 HP wide, 24.5 mm deep`);
  const canonical = `<link rel="canonical" href="${itemUrl}"`;
  expect(shared).toContain(canonical);
  expect(await preview(itemUrl, "Googlebot/2.1")).toContain(canonical);
  expect(shared).toContain(`<meta property="og:image" content="${itemUrl}/picture"`);
  const picture = await visitor.request.get(`${itemUrl}/picture`);
  expect(picture.headers()["content-type"]).toBe("image/png");
  expect((await visitor.request.get("/items/999999999/picture")).status()).toBe(404);
  await find(visitor, name);
  await expect(visitor.getByRole("listitem").filter({ hasText: name })).toContainText("22 HP");
  await visitor.context().close();
});

test("specs that could not be read can be filled in", async ({ page }) => {
  const name = `Panel${randomUUID().slice(0, 8)}`;
  const documentId = await publish(name, "unreadable");
  await waitForSpecs(documentId, "failed");
  await makeAdmin(await signUp(page));
  await page.goto(`/review/specs?document=${documentId}`);
  await expect(page.getByText("The specs could not be read.")).toBeVisible();
  await page.getByRole("textbox", { name: "Width", exact: true }).fill("8");
  await page.getByRole("textbox", { name: "Page for Width" }).fill("1");
  await page.getByRole("button", { name: "Publish specs" }).click();
  await expect(page).toHaveURL("/review/specs");
  await find(page, name);
  await expect(page.getByRole("listitem").filter({ hasText: name })).toContainText("8 HP");
});

test("visitors get a clear answer for missing items and no access to the checks", async ({
  page,
}) => {
  await page.goto("/items/999999999");
  await expect(page.getByText("This page could not be found")).toBeVisible();
  await page.goto("/?q=nothingiscalledthis");
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await page.goto("/review/specs");
  await expect(page).toHaveURL("/sign-in?next=%2Freview%2Fspecs");
});

test("search engines find the public pages only", async ({ request, baseURL }) => {
  const id = await publish(`Panel${randomUUID().slice(0, 8)}`, "Some text");
  const newest = async () => {
    const [row] = (await query("SELECT item_id FROM documents WHERE id = $1", [id])).rows;
    return (await (await request.get("/sitemap.xml")).text()).includes(
      `<loc>${baseURL}/items/${row.item_id}</loc>`,
    );
  };
  await expect.poll(newest, { timeout: 30_000 }).toBe(true);
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain(`<loc>${baseURL}/requests</loc>`);
  expect(sitemap).not.toMatch(/review|answers|upload|sign-/);

  const home = await preview(`${baseURL}/`);
  expect(home).toContain(`<meta property="og:image" content="${baseURL}/picture"`);
  expect((await request.get("/picture")).headers()["content-type"]).toBe("image/png");

  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /answers/");
  expect(robots).toContain(`Sitemap: ${baseURL}/sitemap.xml`);
});

test("an admin adds other names, and misspellings get a suggestion", async ({ page }) => {
  const id = randomUUID().slice(0, 8).replace(/\d/g, "x");
  const name = `Panel${id}`;
  await publish(name, "Some text");
  await makeAdmin(await signUp(page));
  const link = page.getByRole("link", { name }).filter({ visible: true });
  await expect(async () => {
    await page.goto(`/?q=${name}`);
    await expect(link).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 30_000 });

  await page.goto(`/?q=Pnael${id}`);
  await expect(page.getByText("Did you mean")).toBeVisible();
  await link.click();
  await field(page, "Other names").fill(`nick${id}\n?`);
  await page.getByRole("button", { name: "Save names" }).click();
  await expect(page.getByText("each with a letter or digit")).toBeVisible();
  await field(page, "Other names").fill(`nick${id}\n${name}`);
  await page.getByRole("button", { name: "Save names" }).click();
  await expect(page.getByText(`Also called nick${id}`)).toBeVisible();
  await expect(field(page, "Other names")).toHaveValue(`nick${id}`);
  await page.goto(`/?q=nick${id}`);
  await expect(link).toBeVisible();
});

test("unsaved corrections survive opening another manual", async ({ page }) => {
  const names = [0, 1].map(() => `Panel${randomUUID().slice(0, 8)}`);
  const [first, second] = [
    await publish(names[0], "Width 20 HP, power 60 mA"),
    await publish(names[1], "Width 8 HP"),
  ];
  await waitForSpecs(first, "ready");
  await waitForSpecs(second, "ready");
  await makeAdmin(await signUp(page));
  const width = page.getByRole("textbox", { name: "Width", exact: true });
  const note = page.getByText("These are your unsaved changes from earlier.");
  const open = async (name: string) => {
    await page.getByRole("navigation", { name: "Manuals" }).getByText(name).click();
    await expect(page.getByRole("heading", { name: `E2E ${name}` })).toBeVisible();
  };
  await page.goto(`/review/specs?document=${first}`);
  await width.fill("22");
  await expect(note).toHaveCount(0);
  await open(names[1]);
  await expect(width).toHaveValue("8");
  await open(names[0]);
  await expect(width).toHaveValue("22");
  await expect(note).toBeVisible();
  await page.reload();
  await expect(width).toHaveValue("22");
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(width).toHaveValue("20");
  await expect(note).toHaveCount(0);

  // Once saved, the draft is gone.
  await width.fill("24");
  await page.getByRole("button", { name: "Publish specs" }).click();
  await expect(page).toHaveURL("/review/specs");
  await page.goto(`/review/specs?document=${first}`);
  await expect(width).toHaveValue("24");
  await expect(note).toHaveCount(0);
});

test("long lists of uploads have pages, with a way back", async ({ page }) => {
  await query(
    `WITH added AS (
       INSERT INTO documents (sha256, status, uploaded_by, file_name)
       SELECT encode(sha256((random()::text || n)::bytea), 'hex'), 'rejected', 'e2e', 'old.pdf'
       FROM generate_series(1, 51) n RETURNING id
     )
     INSERT INTO submissions (document_id, submitted_by, status, reviewed_by, reason)
     SELECT id, 'e2e', 'rejected', 'e2e', 'Old' FROM added`,
    [],
  );
  await makeAdmin(await signUp(page));
  await page.goto("/review?status=rejected");
  const entries = page.getByRole("navigation", { name: "Uploads" }).getByRole("listitem");
  await expect(entries).toHaveCount(50);
  const back = page.getByRole("link", { name: "Back to the first 50" });
  await expect(back).toHaveCount(0);
  await page.getByRole("link", { name: "Next 50" }).click();
  await expect(page).toHaveURL(/after=/);
  await back.click();
  await expect(page).toHaveURL("/review?status=rejected");
  await expect(entries).toHaveCount(50);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("an admin reaches the form without scrolling past the list and the PDF", async ({ page }) => {
    const name = `Panel${randomUUID().slice(0, 8)}`;
    const other = `Panel${randomUUID().slice(0, 8)}`;
    const document = await publish(name, "Width 20 HP");
    await waitForSpecs(document, "ready");
    await waitForSpecs(await publish(other, "Width 8 HP"), "ready");
    for (const file of [name, other]) {
      const sent = await ai("user", `/documents?file_name=${file}.pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/pdf" },
        body: pdf(`waiting ${file}`),
      });
      expect(sent.ok).toBe(true);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await makeAdmin(await signUp(page));
    await page.setViewportSize({ width: 390, height: 844 });
    const loaded: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/file")) loaded.push(request.url());
    });

    await page.goto(`/review/specs?document=${document}`);
    const width = page.getByRole("textbox", { name: "Width", exact: true });
    await expect(width).toBeVisible();
    expect((await width.boundingBox())!.y).toBeLessThan(2 * 844);
    const entries = page.getByRole("navigation", { name: "Manuals" }).getByRole("listitem");
    await expect(entries).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Open the page for Width" })).toHaveAttribute(
      "href",
      `/api/documents/${document}/file#page=1`,
    );
    const toggle = page.getByRole("button", { name: /Show all \d+ in this list/ });
    await toggle.click();
    await entries.filter({ hasText: other }).click();
    await expect(page.getByRole("heading", { name: `E2E ${other}` })).toBeVisible();
    await expect(entries).toHaveCount(1);

    await page.goto("/review");
    const approve = page.getByRole("button", { name: "Approve" });
    await expect(approve).toBeVisible();
    expect((await approve.boundingBox())!.y).toBeLessThan(2 * 844);
    await expect(page.getByRole("link", { name: "Open the PDF in a new tab" })).toBeVisible();
    expect(loaded).toEqual([]);
  });
});
