import { expect, it } from "vitest";
import { nextPath, signInPath } from "./next-path";

it("accepts pages of this site", () => {
  for (const path of ["/", "/items/12", "/answers/3", "/requests", "/assistants", "/research", "/research/7", "/racks", "/racks/new", "/racks/3", "/racks/3/patches/4", "/upload", "/review/specs", "/review/usage", "/review/manuals/4"]) {
    expect(nextPath(path)).toBe(path);
  }
  expect(signInPath("/items/12")).toBe("/sign-in?next=%2Fitems%2F12");
});

it("refuses everything else", () => {
  for (const path of [
    "//evil.test",
    "/\\evil.test",
    "/.//evil.test",
    "https://evil.test",
    "javascript:alert(1)",
    "/items/1?next=//evil.test",
    "/items/1\n",
    "/items/1/../../x",
    "/api/auth/sign-out",
    "/sign-in",
    "/review/manuals",
    "/racks/3/patches",
    "items/1",
    "",
    undefined,
    ["/upload"],
  ]) {
    expect(nextPath(path), String(path)).toBeUndefined();
  }
  expect(signInPath("/")).toBe("/sign-in");
  expect(signInPath("//evil.test")).toBe("/sign-in");
});
