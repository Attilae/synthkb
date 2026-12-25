import { jwtVerify } from "jose";
import { afterEach, expect, it, vi } from "vitest";
import { signAiToken } from "./ai-token";
import { toRole } from "./roles";

afterEach(() => vi.unstubAllEnvs());

it("signs a short-lived token the AI service accepts", async () => {
  const secret = "s".repeat(32);
  vi.stubEnv("AUTH_TOKEN_SECRET", secret);
  const token = await signAiToken({ id: "user_1", role: "admin" });
  const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
    algorithms: ["HS256"],
    audience: "synthkb-ai",
  });
  expect(payload).toMatchObject({ sub: "user_1", role: "admin" });
  expect(payload.exp! - payload.iat!).toBe(60);
});

it("names a visitor and the hash of their address", async () => {
  const secret = "s".repeat(32);
  vi.stubEnv("AUTH_TOKEN_SECRET", secret);
  const token = await signAiToken({ id: "visitor:1", role: "visitor", address: "abc" });
  const { payload } = await jwtVerify(token, new TextEncoder().encode(secret));
  expect(payload).toMatchObject({ sub: "visitor:1", role: "visitor", address: "abc" });
});

it("refuses to sign with a short secret", async () => {
  vi.stubEnv("AUTH_TOKEN_SECRET", "short");
  await expect(signAiToken({ id: "user_1", role: "user" })).rejects.toThrow("AUTH_TOKEN_SECRET");
});

it("treats every role except admin as user", () => {
  expect([null, undefined, "", "user", "administrator", "admin", "user,admin"].map(toRole)).toEqual(
    ["user", "user", "user", "user", "user", "admin", "admin"],
  );
});
