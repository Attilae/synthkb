import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { chunkingProblem, chunkLimits } from "./manuals";

it("accepts sizes that the AI service accepts", () => {
  expect(chunkingProblem(chunkLimits.usual)).toBeUndefined();
  expect(chunkingProblem({ characters: 300, overlap: 75 })).toBeUndefined();
  expect(chunkingProblem({ characters: 3000, overlap: 0 })).toBeUndefined();
});

it("explains what is wrong with others", () => {
  for (const characters of [299, 3001, 500.5, NaN]) {
    expect(chunkingProblem({ characters, overlap: 0 })).toContain("from 300 to 3000");
  }
  for (const overlap of [-1, 76, 1.5, NaN]) {
    expect(chunkingProblem({ characters: 300, overlap })).toContain("from 0 to 75");
  }
});

it("has the same limits as the AI service", () => {
  const python = readFileSync(new URL("../../ai/src/synthkb/chunk.py", import.meta.url), "utf8");
  const { min, max, usual } = chunkLimits;
  expect(python).toContain(`ge=${min}, le=${max}`);
  expect(python).toContain(`MAX_CHARACTERS = ${usual.characters}\nOVERLAP = ${usual.overlap}`);
  expect(python).toContain("self.overlap * 4 > self.characters");
});
