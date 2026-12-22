// Specs as ai/src/synthkb/specs.py defines them, and how people read and edit them.

import type { UploadedDocument } from "./uploads";

export type Cited<T> = { value: T; page: number };
export type CvRange = { name: string; min_v: number; max_v: number; page: number };

/** The specs that belong on an item page. Its maker, name and kind are the item's own. */
export type Specs = {
  hp: Cited<number> | null;
  depth: Cited<number> | null;
  current_plus_12v_ma: Cited<number> | null;
  current_minus_12v_ma: Cited<number> | null;
  current_plus_5v_ma: Cited<number> | null;
  midi: Cited<string> | null;
  cv_ranges: CvRange[] | null;
};

export type SpecsReview = {
  document: UploadedDocument;
  state: "ready" | "extracting" | "failed" | "not_started";
};

export type SpecsDetail = SpecsReview & {
  reviewed: boolean;
  specs: Specs | null;
  other_manual_in_use: boolean;
};

export const specFields = [
  { key: "hp", label: "Width", unit: "HP" },
  { key: "depth", label: "Depth", unit: "mm" },
  { key: "current_plus_12v_ma", label: "Current at +12 V", unit: "mA" },
  { key: "current_minus_12v_ma", label: "Current at −12 V", unit: "mA" },
  { key: "current_plus_5v_ma", label: "Current at +5 V", unit: "mA" },
  { key: "midi", label: "MIDI", unit: "" },
] as const;

export type SpecField = (typeof specFields)[number]["key"];

const number = (value: number) => String(value).replace("-", "−");

export function volts({ min_v, max_v }: Pick<CvRange, "min_v" | "max_v">): string {
  if (min_v === -max_v && max_v > 0) return `±${number(max_v)}\u00a0V`;
  if (min_v === max_v) return `${number(max_v)}\u00a0V`;
  return `${number(min_v)} to ${number(max_v)}\u00a0V`;
}

/** A form holds text: empty means the manual does not state it. */
export type SpecsDraft = {
  fields: Record<SpecField, { value: string; page: string }>;
  ranges: { id: number; name: string; min_v: string; max_v: string; page: string }[];
};

export function toDraft(specs: Specs | null): SpecsDraft {
  const fields = Object.fromEntries(
    specFields.map(({ key }) => {
      const cited = specs?.[key];
      return [key, { value: String(cited?.value ?? ""), page: String(cited?.page ?? "") }];
    }),
  ) as SpecsDraft["fields"];
  const ranges = (specs?.cv_ranges ?? []).map((range, id) => ({
    id,
    name: range.name,
    min_v: String(range.min_v),
    max_v: String(range.max_v),
    page: String(range.page),
  }));
  return { fields, ranges };
}

/** Accepts a decimal comma and a real minus sign. */
function parse(text: string): number | undefined {
  const plain = text.trim().replace(",", ".").replace("−", "-");
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : undefined;
}

function parsePage(text: string): number | undefined {
  return /^[1-9]\d{0,4}$/.test(text.trim()) ? Number(text) : undefined;
}

/** The specs to save, or what to fix first. */
export function fromDraft({ fields, ranges }: SpecsDraft): { specs: Specs } | { error: string } {
  const specs: Specs = {
    hp: null,
    depth: null,
    current_plus_12v_ma: null,
    current_minus_12v_ma: null,
    current_plus_5v_ma: null,
    midi: null,
    cv_ranges: null,
  };
  for (const { key, label } of specFields) {
    const text = fields[key].value.trim();
    if (!text) continue;
    const page = parsePage(fields[key].page);
    if (!page) return { error: `Give the page for ${label}.` };
    if (key === "midi") {
      specs.midi = { value: text, page };
      continue;
    }
    const value = parse(text);
    if (value === undefined || value < 0 || (key === "hp" && !Number.isInteger(value))) {
      return { error: `${label} must be a ${key === "hp" ? "whole " : ""}number.` };
    }
    specs[key] = { value, page };
  }
  const rows: CvRange[] = [];
  for (const range of ranges) {
    const name = range.name.trim();
    if (!name) return { error: "Name every voltage range, or remove it." };
    const [min_v, max_v] = [parse(range.min_v), parse(range.max_v)];
    if (min_v === undefined || max_v === undefined || min_v > max_v) {
      return { error: `Check the voltages for ${name}.` };
    }
    const page = parsePage(range.page);
    if (!page) return { error: `Give the page for ${name}.` };
    rows.push({ name, min_v, max_v, page });
  }
  if (rows.length) specs.cv_ranges = rows;
  return { specs };
}
