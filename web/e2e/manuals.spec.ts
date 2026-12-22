import { randomUUID } from "node:crypto";
import { ai, expect, makeAdmin, pdf, signUp, test } from "./helpers";

type Found = { results: { text: string; page: number; item: { name: string } }[] };

test("an uploaded manual is reviewed, published and found", async ({ page }) => {
  await makeAdmin(await signUp(page));
  const waiting = async () => {
    await page.goto("/admin");
    const line = page.getByText(/^Uploads waiting for review: \d+/);
    return Number((await line.innerText()).match(/\d+/)![0]);
  };
  const before = await waiting();

  // Unique, so the test can run again against the same database.
  const word = `knob${randomUUID().replaceAll("-", "")}`;
  const file = pdf(`Turn ${word} to set the rise time`);
  const upload = () =>
    ai("user", "/documents", {
      method: "POST",
      body: file,
      headers: { "Content-Type": "application/pdf" },
    });
  const uploaded = await upload();
  expect(uploaded.status).toBe(201);
  const { document_id, submission_id } = await uploaded.json();
  expect((await upload()).status).toBe(409);
  expect(await waiting()).toBe(before + 1);

  const search = async () => {
    const response = await ai("user", `/search?q=${word}`);
    expect(response.status).toBe(200);
    const { results }: Found = await response.json();
    return results.filter((result) => result.text.includes(word));
  };
  expect(await search()).toEqual([]);

  const original = await ai("admin", `/documents/${document_id}/file`);
  expect(await original.text()).toBe(file);

  const approve = (role: "user" | "admin") =>
    ai(role, `/submissions/${submission_id}/approve`, {
      method: "POST",
      body: JSON.stringify({ new_item: { maker: "E2E", name: word, kind: "module" } }),
      headers: { "Content-Type": "application/json" },
    });
  expect((await approve("user")).status).toBe(403);
  expect((await approve("admin")).status).toBe(200);
  expect(await waiting()).toBe(before);

  // The worker is a separate process, so give it time to pick up the job.
  await expect.poll(search, { timeout: 30_000 }).toHaveLength(1);
  expect((await search())[0]).toMatchObject({ page: 1, item: { name: word } });
});
