import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { hashAddress, network, newVisitorCookie, readVisitorCookie } from "./visitor-id";

beforeAll(() => void vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(32)));
afterAll(() => void vi.unstubAllEnvs());

it("only accepts its own cookies", () => {
  const cookie = newVisitorCookie();
  expect(readVisitorCookie(cookie)).toBe(`visitor:${cookie.slice(0, 36)}`);
  expect(newVisitorCookie()).not.toBe(cookie);
  const other = "00000000-0000-4000-8000-000000000000";
  for (const wrong of [undefined, "", other, other + cookie.slice(36), `${cookie}0`]) {
    expect(readVisitorCookie(wrong)).toBeUndefined();
  }
  vi.stubEnv("BETTER_AUTH_SECRET", "t".repeat(32));
  expect(readVisitorCookie(cookie)).toBeUndefined();
  vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(32));
});

it("counts an IPv6 block as one network", () => {
  expect(network("192.0.2.7")).toBe("192.0.2.7");
  expect(network("::ffff:192.0.2.7")).toBe("192.0.2.7");
  expect(network("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
  expect(network("2001:0DB8:0001:0002:ffff:1:2:3")).toBe("2001:db8:1:2::/64");
  expect(network("2001:db8::1")).toBe("2001:db8:0:0::/64");
  expect(network("::1")).toBe("0:0:0:0::/64");
  expect(network("fe80::1%en0")).toBe("fe80:0:0:0::/64");
  expect(network("not an address")).toBe("unknown");
});

it("hashes the address the host reports", () => {
  const real = hashAddress(new Headers({ "x-real-ip": "192.0.2.7" }));
  expect(real).toMatch(/^[0-9a-f]{64}$/);
  const chosen = { "x-real-ip": "192.0.2.7", "x-forwarded-for": "198.51.100.1" };
  expect(hashAddress(new Headers(chosen))).toBe(real);
  expect(hashAddress(new Headers({ "x-forwarded-for": "192.0.2.7, 10.0.0.1" }))).toBe(real);
  expect(hashAddress(new Headers())).not.toBe(real);
});
