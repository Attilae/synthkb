import { expect, it } from "vitest";
import { itemDescription, type ItemPage } from "./catalog";
import type { Specs } from "./specs";

const item: ItemPage = {
  id: 1,
  maker: "Make Noise",
  name: "Maths",
  kind: "module",
  aliases: [],
  functions: [],
  specs: null,
  specs_document_id: null,
  picture: null,
  documents: [],
};
const specs: Specs = {
  hp: { value: 20, page: 3 },
  depth: { value: 24, page: 3 },
  current_plus_12v_ma: { value: 60, page: 3 },
  current_minus_12v_ma: null,
  current_plus_5v_ma: null,
  midi: null,
  cv_ranges: null,
};

it("describes an item with the specs it has", () => {
  expect(itemDescription({ ...item, specs })).toBe(
    "Make Noise Maths, a Eurorack module, 20 HP wide, 24 mm deep, 60 mA at +12 V. See its checked specs, or ask its manual and get answers with the page they are on.",
  );
  expect(itemDescription({ ...item, specs: { ...specs, hp: null, depth: null } })).toMatch(
    /^Make Noise Maths, a Eurorack module, 60 mA at \+12 V\./,
  );
});

it("says nothing about specs that nobody checked", () => {
  expect(itemDescription(item)).toBe(
    "Make Noise Maths, a Eurorack module. Ask its manual and get answers with the page they are on.",
  );
  expect(itemDescription({ ...item, kind: "other" })).toMatch(/^Make Noise Maths\. Ask/);
});
