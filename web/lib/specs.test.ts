import { expect, test } from "vitest";
import { type CatalogItem, closeItems, filterItems, sourcePage } from "./catalog";
import { fromDraft, type Specs, toDraft, volts } from "./specs";

const specs: Specs = {
  hp: { value: 20, page: 4 },
  depth: { value: 24.5, page: 4 },
  current_plus_12v_ma: { value: 60, page: 4 },
  current_minus_12v_ma: null,
  current_plus_5v_ma: null,
  midi: null,
  cv_ranges: [{ name: "Rise", min_v: -8, max_v: 8, page: 6 }],
};

test("a draft that is not edited saves the same specs", () => {
  expect(fromDraft(toDraft(specs))).toEqual({ specs });
});

test("nothing filled in means nothing stated", () => {
  const result = fromDraft(toDraft(null));
  expect("specs" in result && Object.values(result.specs).every((value) => value === null)).toBe(
    true,
  );
});

test("a decimal comma and a minus sign are understood", () => {
  const draft = toDraft(specs);
  draft.fields.depth.value = "24,5";
  draft.ranges[0].min_v = "−8";
  expect(fromDraft(draft)).toEqual({ specs });
});

test.each([
  ["hp", { value: "20", page: "" }, "Give the page for Width."],
  ["hp", { value: "20.5", page: "4" }, "Width must be a whole number."],
  ["depth", { value: "24 mm", page: "4" }, "Depth must be a number."],
  ["current_plus_12v_ma", { value: "-60", page: "4" }, "Current at +12 V must be a number."],
] as const)("%s with %o is refused", (key, value, error) => {
  const draft = toDraft(specs);
  draft.fields[key] = value;
  expect(fromDraft(draft)).toEqual({ error });
});

test("voltage ranges must be complete and in order", () => {
  for (const change of [{ min_v: "9" }, { max_v: "" }]) {
    const draft = toDraft(specs);
    Object.assign(draft.ranges[0], change);
    expect(fromDraft(draft)).toEqual({ error: "Check the voltages for Rise." });
  }
});

test("voltages read naturally", () => {
  expect(volts({ min_v: -8, max_v: 8 })).toBe("±8\u00a0V");
  expect(volts({ min_v: 0, max_v: 5 })).toBe("0 to 5\u00a0V");
  expect(volts({ min_v: -3, max_v: 7 })).toBe("−3 to 7\u00a0V");
});

test("items are found by maker, name and alias, ignoring punctuation", () => {
  const item = (id: number, maker: string, name: string, kind: CatalogItem["kind"]) => ({
    id, maker, name, kind, hp: null, picture: null, aliases: id === 1 ? ["PPW"] : [],
    functions: (id === 1 ? ["clock", "lfo"] : []) as CatalogItem["functions"],
  });
  const items = [
    item(1, "ALM", "Pamela's Pro Workout", "module"),
    item(2, "Make Noise", "0-Coast", "synth"),
  ];
  const ids = (filter: object) =>
    filterItems(items, { q: "", kind: "", maker: "", functions: [], ...filter }).map(({ id }) => id);
  expect(ids({})).toEqual([1, 2]);
  expect(ids({ q: "pamelas alm" })).toEqual([1]);
  expect(ids({ q: "ppw" })).toEqual([1]);
  expect(ids({ q: "0coast" })).toEqual([2]);
  expect(ids({ kind: "synth" })).toEqual([2]);
  expect(ids({ maker: "ALM", kind: "synth" })).toEqual([]);
  expect(ids({ functions: ["lfo"] })).toEqual([1]);
  expect(ids({ functions: ["lfo", "clock"] })).toEqual([1]);
  expect(ids({ functions: ["lfo", "vca"] })).toEqual([]);
});

test("only a link to a PDF gets a page", () => {
  expect(sourcePage("https://example.com/maths.pdf#x", 4)).toBe(
    "https://example.com/maths.pdf#page=4",
  );
  expect(sourcePage("https://example.com/maths", 4)).toBeUndefined();
  expect(sourcePage("javascript:alert(1)//.pdf", 4)).toBeUndefined();
  expect(sourcePage(null, 4)).toBeUndefined();
});

test("a misspelled name finds close items, but not other models", () => {
  const items = [
    { id: 1, maker: "Make Noise", name: "Morphagene", kind: "module", aliases: [], functions: [], hp: null, picture: null },
    { id: 2, maker: "Expert Sleepers", name: "disting mk4", kind: "module", aliases: [], functions: [], hp: null, picture: null },
    { id: 3, maker: "Arturia", name: "MicroFreak", kind: "synth", aliases: ["Freak"], functions: [], hp: null, picture: null },
  ] satisfies CatalogItem[];
  const close = (q: string) => closeItems(items, q).map(({ id }) => id);
  expect(close("morphagen")).toEqual([1]);
  expect(close("make noise morhpagene")).toEqual([1]);
  expect(close("micro fraek")).toEqual([3]);
  expect(close("disting mk3")).toEqual([]);
  expect(close("minifreak")).toEqual([]);
  expect(close("")).toEqual([]);
});
