import { expect, it } from "vitest";
import { parseDraft } from "./draft-store";

it("only returns a draft made from the same values", () => {
  const text = JSON.stringify({ base: "a", draft: { width: "22" } });
  expect(parseDraft(text, "a")).toEqual({ width: "22" });
  expect(parseDraft(text, "b")).toBeUndefined();
  expect(parseDraft(null, "a")).toBeUndefined();
  expect(parseDraft("not json", "a")).toBeUndefined();
  expect(parseDraft("null", "a")).toBeUndefined();
});
