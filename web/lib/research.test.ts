import { expect, it } from "vitest";
import { checkRows, type Decided, type RackReport, searchedWeb, stepText } from "./research";

const check = { status: "not_checked", used: 0, available: null, not_stated: [] } as const;

const report: RackReport = {
  width_hp: { ...check, status: "fits", used: 34, available: 84, rows: [["Maths", "Rings"]] , not_stated: [] },
  power_ma: [
    { ...check, rail: "+12V", not_stated: [] },
    { ...check, rail: "-12V", not_stated: [] },
    { ...check, rail: "+5V", not_stated: [] },
  ],
  modules: [
    {
      item_id: 1, name: "Maths", quantity: 1, document_id: 10, hp: { value: 20, page: 5 },
      current_plus_12v_ma: null, current_minus_12v_ma: null, current_plus_5v_ma: null,
    },
    {
      item_id: 2, name: "Rings", quantity: 1, document_id: null, hp: { value: 14, page: 7 },
      current_plus_12v_ma: null, current_minus_12v_ma: null, current_plus_5v_ma: null,
    },
  ],
};

const approved: Decided = {
  call_id: "a", item_id: 2, item: "Rings", field: "hp", value: 14, document_id: 20, page: 7,
  quote: "14 HP", use: true, corrected: false,
};

it("shows the checks that had a limit, and who vouches for each value", () => {
  const rows = checkRows(report, [approved]);
  expect(rows.map(({ name }) => name)).toEqual(["Width"]);
  expect(rows[0].modules.map(({ documentId, approved }) => [documentId, approved])).toEqual([
    [10, false],
    [20, true],
  ]);
});

it("does not count a refused value, and shows all totals without a limit", () => {
  const totals = { ...report, width_hp: { ...report.width_hp, status: "not_checked" as const } };
  const rows = checkRows(totals, [{ ...approved, use: false }]);
  expect(rows).toHaveLength(4);
  expect(rows[0].modules[1].approved).toBe(false);
});

it("says what a step did, also when the model called something unknown", () => {
  expect(stepText({ tool: "search_manuals", text: "How wide?", item: "Make Noise Maths" })).toBe(
    "Searched the Make Noise Maths manual: How wide?",
  );
  expect(stepText({ tool: "rm", text: null, item: null })).toBe("Tried something that did not work");
});

it("knows when a run went on to the web", () => {
  const step = (tool: string) => ({ tool, text: null, item: null });
  expect(searchedWeb({ log: [step("search_manuals"), step("answer")] })).toBe(false);
  expect(searchedWeb({ log: [step("answer"), step("plan_web")] })).toBe(true);
  expect(stepText({ ...step("search_web"), text: "Plaits chip" })).toBe("Searched the web: Plaits chip");
});
