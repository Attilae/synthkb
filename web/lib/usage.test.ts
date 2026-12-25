import { expect, it } from "vitest";
import { dollars, scale } from "./usage";

it("shows small costs without rounding them away", () => {
  expect(dollars(0)).toBe("$0");
  expect(dollars(0.00001)).toBe("under $0.0001");
  expect(dollars(0.00126)).toBe("$0.0013");
  expect(dollars(12.345)).toBe("$12.35");
});

it("makes a scale of round values that covers the highest bar", () => {
  expect(scale(0)).toEqual([0]);
  expect(scale(1, true)).toEqual([0, 1]);
  expect(scale(7, true)).toEqual([0, 2, 4, 6, 8]);
  expect(scale(0.0027)).toEqual([0, 0.001, 0.002, 0.003]);
  for (const max of [0.0013, 0.3, 1, 3, 9, 11, 250]) {
    const ticks = scale(max, max >= 1);
    expect(ticks.at(-1), String(max)).toBeGreaterThanOrEqual(max);
    expect(ticks.length, String(max)).toBeLessThanOrEqual(6);
  }
});
