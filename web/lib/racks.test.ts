import { expect, it } from "vitest";
import { addModule, fromDraft, type Jack, jacksOf, MAX_COPIES, toDraft } from "./racks";

const draft = { ...toDraft(), modules: [{ item_id: 1, quantity: 1 }] };

it("sends what is known, and nothing for empty fields", () => {
  expect(fromDraft(draft)).toEqual({
    modules: draft.modules,
    rack: { row_hp: null, plus_12v_ma: null, minus_12v_ma: null, plus_5v_ma: null },
  });
  const supply = { plus_12v_ma: "1200", minus_12v_ma: "−500", plus_5v_ma: "0,5" };
  expect(fromDraft({ ...draft, rows: ["84", " ", "104"], supply })).toMatchObject({
    rack: { row_hp: [84, 104], plus_12v_ma: 1200, minus_12v_ma: 500, plus_5v_ma: 0.5 },
  });
});

it("says which number is wrong", () => {
  for (const row of ["84.5", "0", "wide", "1001"]) {
    expect(fromDraft({ ...draft, rows: [row] })).toHaveProperty("error");
  }
  expect(fromDraft({ ...draft, supply: { ...draft.supply, plus_5v_ma: "2 A" } })).toEqual({
    error: "Write the current at +5 V in mA, like 1200.",
  });
});

it("counts a module that is added again", () => {
  expect(addModule(draft.modules, 1)).toEqual([{ item_id: 1, quantity: 2 }]);
  expect(addModule(draft.modules, 2)).toHaveLength(2);
  expect(addModule([{ item_id: 1, quantity: MAX_COPIES }], 1)[0].quantity).toBe(MAX_COPIES);
});

it("lists each jack of a patch once", () => {
  const jack = (name: string): Jack => ({
    item_id: 1, item: "A", copy_number: null, name, document_id: 1, page: 1, quote: name,
  });
  const cable = (input: string) => ({ output: jack("Out"), input: jack(input), why: "", shared: true });
  const patch = {
    title: "", idea: "", sound: "", settings: [], listen: jack("Main"),
    cables: [cable("In"), cable("CV")],
  };
  expect(jacksOf(patch).map(({ name }) => name)).toEqual(["Out", "In", "CV", "Main"]);
});
