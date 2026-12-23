import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { ai, expect, field, makeAdmin, pdf, signUp, test } from "./helpers";

type Found = { results: { text: string; page: number; item: { name: string } }[] };

/** Unique, so the tests can run again against the same database. */
const unique = () => `knob${randomUUID().replaceAll("-", "")}`;

async function choose(page: Page, name: string, content: string, mimeType = "application/pdf") {
  await page.getByLabel("PDF file").setInputFiles({
    name,
    mimeType,
    buffer: Buffer.from(content, "latin1"),
  });
}

async function upload(page: Page, name: string, content: string) {
  await page.goto("/upload");
  await choose(page, name, content);
  await page.getByRole("button", { name: "Send for review" }).click();
}

/** The status shown beside one of the user's own uploads. */
const own = (page: Page, title: string) => page.getByRole("listitem").filter({ hasText: title });

async function search(word: string) {
  const response = await ai("user", `/search?q=${word}`);
  expect(response.status).toBe(200);
  const { results }: Found = await response.json();
  return results.filter((result) => result.text.includes(word));
}

async function openReview(page: Page, title: string) {
  await page.goto("/review");
  // Oldest first, so earlier runs may have left others in front.
  await page.getByRole("navigation", { name: "Uploads" }).getByText(title).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
}

test("an uploaded manual is approved, published and found", async ({ page }) => {
  await makeAdmin(await signUp(page, "Robin"));
  const word = unique();
  // Over the 1 MB and 10 MB limits Next.js puts on some requests.
  const file = pdf(`Turn ${word} to set the rise time`) + "%".repeat(12 * 1024 * 1024);
  await upload(page, `${word}.pdf`, file);
  await expect(page.getByText("Sent. It is now in your list.")).toBeVisible();
  await expect(own(page, `${word}.pdf`)).toContainText("Waiting for review");

  await upload(page, "same-file.pdf", file);
  await expect(page.getByText("We already have this exact file")).toBeVisible();
  expect(await search(word)).toEqual([]);

  await openReview(page, `${word}.pdf`);
  await expect(page.getByText("Sent by Robin")).toBeVisible();
  const src = await page.getByTitle(`PDF: ${word}.pdf`).getAttribute("src");
  const shown = await page.request.get(src!);
  expect(shown.headers()["content-type"]).toBe("application/pdf");
  expect((await shown.body()).equals(Buffer.from(file, "latin1"))).toBe(true);

  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Fill in the maker and name first.")).toBeVisible();
  await field(page, "Maker").fill("E2E");
  await field(page, "Name").fill(word);
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: `${word}.pdf` })).toHaveCount(0);

  // The worker is a separate process, so give it time to pick up the job.
  await expect.poll(() => search(word), { timeout: 30_000 }).toHaveLength(1);
  expect((await search(word))[0]).toMatchObject({ page: 1, item: { name: word } });
  await page.goto("/upload");
  await expect(own(page, `E2E ${word}`)).toContainText("Published");

  // A second manual for it: the uploader picks the item, and the admin confirms.
  await page.getByRole("combobox", { name: "What is it for?" }).selectOption(`E2E ${word}`);
  await choose(page, "second.pdf", pdf(`${word} second edition`));
  await page.getByRole("button", { name: "Send for review" }).click();
  await expect(own(page, `E2E ${word}`)).toHaveCount(2);
  await openReview(page, `E2E ${word}`);
  await page.getByRole("button", { name: "Approve" }).click();
  await expect.poll(() => search(word), { timeout: 30_000 }).toHaveLength(2);

  // The newest approved one comes first.
  await page.goto("/review?status=approved");
  await expect(page.getByRole("heading", { name: `E2E ${word}` })).toBeVisible();
  await page.getByRole("button", { name: "Withdraw this manual" }).click();
  await page.getByRole("button", { name: "Withdraw", exact: true }).click();
  await expect(page.getByText("Give a reason first.")).toBeVisible();
  await field(page, "Why are you withdrawing it?").fill("The maker asked us to.");
  await page.getByRole("button", { name: "Withdraw", exact: true }).click();
  await expect(page.getByText("Withdrawn: The maker asked us to.")).toBeVisible();
  expect(await search(word)).toHaveLength(1);
  await page.goto("/upload");
  await expect(page.getByText("Reason: The maker asked us to.").first()).toBeVisible();
});

test("the forms are filled in from the PDF", async ({ page }) => {
  await makeAdmin(await signUp(page));
  const word = unique();
  const says = (name: string) =>
    pdf(
      `maker: E2E; name: ${name}; kind: synth; language: de; revision: v2 2021;` +
        " source_url: example.com/manuals; rights_note: Made by E2E;",
    );
  await page.goto("/upload");
  await choose(page, `${word}.pdf`, says(word));
  await expect(page.getByText(`It looks like the E2E ${word}`)).toBeVisible();
  await expect(field(page, "Revision")).toHaveValue("v2 2021");
  await expect(field(page, "Language")).toHaveValue("de");
  await expect(field(page, "Where did you get it?")).toHaveValue("https://example.com/manuals");
  await expect(field(page, "Rights note")).toHaveValue("Made by E2E");

  // Another file empties what the first one filled in, but not what was typed.
  await field(page, "Revision").fill("mine");
  await choose(page, "other.pdf", pdf(`nothing ${word}`));
  await expect(page.getByText("This PDF doesn't state its details.")).toBeVisible();
  await expect(field(page, "Rights note")).toHaveValue("");
  await expect(field(page, "Language")).toHaveValue("en");
  await expect(field(page, "Revision")).toHaveValue("mine");

  await choose(page, `${word}.pdf`, says(word));
  await expect(field(page, "Language")).toHaveValue("de");
  await page.getByRole("button", { name: "Send for review" }).click();
  await expect(page.getByText("Sent. It is now in your list.")).toBeVisible();
  await expect(field(page, "Rights note")).toHaveValue("");

  await openReview(page, `${word}.pdf`);
  await expect(page.getByText("German, mine")).toBeVisible();
  await expect(field(page, "Maker")).toHaveValue("E2E");
  await expect(field(page, "Name")).toHaveValue(word);
  await expect(field(page, "Kind")).toHaveValue("synth");
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: `${word}.pdf` })).toHaveCount(0);

  // The item exists now, so both forms choose it. The comment makes this another file.
  await page.goto("/upload");
  await choose(page, `again-${word}.pdf`, `${says(word)}% again`);
  await expect(page.getByText("Filled in from the PDF.")).toBeVisible();
  const chosen = page.getByRole("combobox", { name: "What is it for?" }).locator("option:checked");
  await expect(chosen).toHaveText(`E2E ${word}`);
  await page.getByRole("combobox", { name: "What is it for?" }).selectOption("");
  await page.getByRole("button", { name: "Send for review" }).click();
  await expect(page.getByText("Sent. It is now in your list.")).toBeVisible();
  await openReview(page, `again-${word}.pdf`);
  await expect(page.getByLabel("Use an item we have")).toBeChecked();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: `again-${word}.pdf` })).toHaveCount(0);
});

test("a rejected uploader sees the reason, and others cannot see the file", async ({
  page,
  browser,
}) => {
  const name = `${unique()}.pdf`;
  await signUp(page, "Sam");
  await upload(page, name, pdf(name));
  await expect(own(page, name)).toContainText("Waiting for review");

  const context = await browser.newContext({
    extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.7" },
  });
  const admin = await context.newPage();
  await makeAdmin(await signUp(admin));
  await openReview(admin, name);
  const src = await admin.getByTitle(`PDF: ${name}`).getAttribute("src");
  expect((await admin.request.get(src!)).status()).toBe(200);
  expect((await page.request.get(src!)).status()).toBe(404);

  await admin.getByRole("button", { name: "Reject", exact: true }).click();
  await admin.getByRole("button", { name: "Reject upload" }).click();
  await expect(admin.getByText("Give a reason first.")).toBeVisible();
  await field(admin, "Why are you rejecting it?").fill("The scan is too blurry.");
  await admin.getByRole("button", { name: "Reject upload" }).click();
  await expect(admin.getByRole("heading", { name })).toHaveCount(0);
  await admin.getByRole("link", { name: "Rejected" }).click();
  await expect(admin.getByText("Rejected: The scan is too blurry.")).toBeVisible();
  await context.close();

  await page.reload();
  await expect(own(page, name)).toContainText("Reason: The scan is too blurry.");
});

test("a manual that could not be read can be tried again", async ({ page }) => {
  await makeAdmin(await signUp(page));
  const word = unique();
  // A page without text, like a scan.
  await upload(page, `${word}.pdf`, `${pdf("")}% ${word}`);
  await expect(page.getByText("Sent. It is now in your list.")).toBeVisible();
  await openReview(page, `${word}.pdf`);
  await field(page, "Maker").fill("E2E");
  await field(page, "Name").fill(word);
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: `${word}.pdf` })).toHaveCount(0);

  await expect(async () => {
    await page.goto("/review?status=approved");
    await expect(page.getByText("preparing it for search failed")).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: `E2E ${word}` })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText(/waiting to be prepared|being prepared/)).toBeVisible();
});

test("files that are not PDFs are refused", async ({ page, request }) => {
  const post = { data: "%PDF-1.4", headers: { "Content-Type": "application/pdf" } };
  expect((await request.post("/api/uploads", post)).status()).toBe(401);

  await signUp(page);
  await page.goto("/upload");
  await page.getByRole("button", { name: "Send for review" }).click();
  await expect(page.getByText("Choose a PDF first.")).toBeVisible();
  await choose(page, "notes.txt", "hello", "text/plain");
  await expect(page.getByText("That isn't a PDF.")).toBeVisible();
  // Only looks like one: the AI service checks the content.
  await upload(page, "fake.pdf", "hello");
  await expect(page.getByText("That isn't a PDF.")).toBeVisible();
});
