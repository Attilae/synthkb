import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isHuman, turnstileKeys } from "./turnstile";

const answer = vi.fn();

beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_URL", "https://synthkb.test");
  vi.stubEnv("TURNSTILE_SITE_KEY", "0x4site");
  vi.stubEnv("TURNSTILE_SECRET_KEY", "0x4secret");
  vi.stubGlobal("fetch", answer);
  vi.spyOn(console, "warn").mockReturnValue();
  vi.spyOn(console, "error").mockReturnValue();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  answer.mockReset();
});

const good = { success: true, action: "ask", hostname: "synthkb.test" };

it("accepts a token made for this action on this site", async () => {
  answer.mockResolvedValue(Response.json(good));
  expect(await isHuman("token", "ask")).toBe(true);
  expect(JSON.parse(answer.mock.calls[0][1].body)).toEqual({
    secret: "0x4secret",
    response: "token",
  });
});

it("refuses in every other case", async () => {
  for (const result of [
    { ...good, success: false, "error-codes": ["timeout-or-duplicate"] },
    { ...good, action: "sign-up" },
    { ...good, hostname: "evil.test" },
    { success: true },
  ]) {
    answer.mockResolvedValueOnce(Response.json(result));
    expect(await isHuman("token", "ask")).toBe(false);
  }
  answer.mockRejectedValueOnce(new Error("down"));
  expect(await isHuman("token", "ask")).toBe(false);
  answer.mockResolvedValueOnce(new Response("oops", { status: 500 }));
  expect(await isHuman("token", "ask")).toBe(false);

  const calls = answer.mock.calls.length;
  for (const token of [undefined, null, "", "x".repeat(2049)]) {
    expect(await isHuman(token, "ask")).toBe(false);
  }
  vi.stubEnv("TURNSTILE_SECRET_KEY", "");
  expect(await isHuman("token", "ask")).toBe(false);
  expect(answer).toHaveBeenCalledTimes(calls);
});

it("only takes Cloudflare's test keys without https", async () => {
  vi.stubEnv("TURNSTILE_SECRET_KEY", "1x0000000000000000000000000000000AA");
  expect(turnstileKeys()).toBeUndefined();
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  expect(turnstileKeys()).toBeDefined();
  answer.mockResolvedValue(Response.json({ success: true, hostname: "example.com" }));
  expect(await isHuman("token", "ask")).toBe(true);
});
