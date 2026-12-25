import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { functionsIn, moduleFunctions } from "./functions";

it("names every function the AI service knows", () => {
  const models = readFileSync("../ai/src/synthkb/models.py", "utf8");
  const [, body] = /class ModuleFunction\(StrEnum\):([^]*?)\nclass /.exec(models)!;
  const known = [...body.matchAll(/^ {4}[A-Z]+ = "(\w+)"$/gm)].map(([, name]) => name);
  expect(Object.keys(moduleFunctions).sort()).toEqual(known.sort());
});

it("reads both fields of a form", () => {
  const form = new FormData();
  form.append("function", "");
  form.append("function", "vca");
  expect(functionsIn(form)).toEqual(["vca"]);
  form.append("function", "vca");
  expect(functionsIn(form)).toEqual(["vca"]);
});
