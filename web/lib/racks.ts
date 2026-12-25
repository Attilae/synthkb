// The shapes ai/src/synthkb/racks.py and patches.py return, and the planner's form.

import type { CitedManual } from "./answers";
import type { RackReport } from "./research";

export type Pick = { item_id: number; quantity: number };

/** Null is not known. */
export type Case = {
  row_hp: number[] | null;
  plus_12v_ma: number | null;
  minus_12v_ma: number | null;
  plus_5v_ma: number | null;
};

export type Contents = { modules: Pick[]; rack: Case };

export type RackCheck = {
  report: RackReport;
  /** Items without a published manual. */
  unavailable: number[];
  manuals: { id: number; source_url: string | null }[];
};

export type RackSummary = { id: number; name: string; modules: number; updated_at: string };
export type Rack = Contents & { id: number; name: string; check: RackCheck };

export const supplies = [
  ["plus_12v_ma", "+12 V"],
  ["minus_12v_ma", "−12 V"],
  ["plus_5v_ma", "+5 V"],
] as const;

export const MAX_ROWS = 12;
export const MAX_COPIES = 20;
export const MAX_GOAL = 300;

/** A form holds text: empty means not known. */
export type RackDraft = {
  name: string;
  modules: Pick[];
  rows: string[];
  supply: Record<(typeof supplies)[number][0], string>;
};

const text = (value: number | null) => (value === null ? "" : String(value));

export function toDraft(rack?: Rack): RackDraft {
  return {
    name: rack?.name ?? "",
    modules: rack?.modules ?? [],
    rows: rack?.rack.row_hp?.map(String) ?? [""],
    supply: {
      plus_12v_ma: text(rack?.rack.plus_12v_ma ?? null),
      minus_12v_ma: text(rack?.rack.minus_12v_ma ?? null),
      plus_5v_ma: text(rack?.rack.plus_5v_ma ?? null),
    },
  };
}

/** What to send, or what to fix first. */
export function fromDraft({ modules, rows, supply }: RackDraft): Contents | { error: string } {
  const widths = rows.map((row) => row.trim()).filter(Boolean);
  if (widths.some((row) => !/^\d+$/.test(row) || Number(row) < 1 || Number(row) > 1000)) {
    return { error: "The width of a row is a whole number of HP, like 84." };
  }
  const milliamps = {} as Omit<Case, "row_hp">;
  for (const [key, label] of supplies) {
    // Supplies often print the current at −12 V with a minus.
    const value = supply[key].trim().replace(",", ".").replace(/^[-−]/, "");
    if (value && (!/^\d+(\.\d+)?$/.test(value) || Number(value) > 100_000)) {
      return { error: `Write the current at ${label} in mA, like 1200.` };
    }
    milliamps[key] = value ? Number(value) : null;
  }
  return { modules, rack: { row_hp: widths.length ? widths.map(Number) : null, ...milliamps } };
}

/** Adds one, up to what the AI service accepts. */
export function addModule(modules: Pick[], itemId: number): Pick[] {
  if (!modules.some(({ item_id }) => item_id === itemId)) {
    return [...modules, { item_id: itemId, quantity: 1 }];
  }
  return modules.map((pick) =>
    pick.item_id === itemId
      ? { ...pick, quantity: Math.min(MAX_COPIES, pick.quantity + 1) }
      : pick,
  );
}

/** A jack or control, and the quote from the manual that names it. */
export type Jack = {
  item_id: number;
  item: string;
  /** Which one, if the rack has several of the module. */
  copy_number: number | null;
  name: string;
  document_id: number;
  page: number;
  quote: string;
};

export type Patch = {
  title: string;
  idea: string;
  cables: { output: Jack; input: Jack; why: string; shared: boolean }[];
  settings: { control: Jack; position: string }[];
  listen: Jack;
  sound: string;
};

type Status = "pending" | "ready" | "not_found" | "failed" | "withdrawn";

export type SuggestionSummary = {
  id: number;
  goal: string | null;
  created_at: string;
  status: Status;
  titles: string[];
};

export type Suggestion = {
  id: number;
  rack_id: number;
  rack_name: string;
  goal: string | null;
  created_at: string;
  status: Status;
  patches: Patch[];
  manuals: CitedManual[];
  left_out: string[];
};

export const moduleName = ({ item, copy_number }: Jack) =>
  copy_number ? `${item} (number ${copy_number})` : item;

/** Every jack and control of a patch, each once. */
export function jacksOf({ cables, settings, listen }: Patch): Jack[] {
  const all = [
    ...cables.flatMap(({ output, input }) => [output, input]),
    ...settings.map(({ control }) => control),
    listen,
  ];
  return [...new Map(all.map((jack) => [`${jack.item_id} ${jack.name} ${jack.page}`, jack])).values()];
}

/** Why something was refused, from the error code the AI service sent. */
export function rackError(code: string): string {
  switch (code) {
    case "too_many_racks":
      return "You have 20 racks, which is the limit. Delete one first.";
    case "rack_not_found":
      return "This rack no longer exists.";
    case "item_not_found":
      return "One of these modules is no longer available. Remove it and try again.";
    case "no_name":
      return "Give the rack a name.";
    case "status_422":
      return "Something in this rack is not right. Check the name and the numbers.";
    default:
      return "This isn't working right now. Try again in a moment.";
  }
}

export function patchError(code: string): string {
  switch (code) {
    case "daily_limit":
      return "You have asked for suggestions 10 times in the last 24 hours, which is the limit. Try again later.";
    case "spending_limit":
      return "Synth KB has reached its limit for AI today. Try again later.";
    case "patches_failed":
      return "We couldn't make a patch that the manuals back up. Try again, or describe something else. This one doesn't count towards your daily limit.";
    case "status_422":
      return `Describe it in 3 to ${MAX_GOAL} characters, or leave it empty.`;
    default:
      return rackError(code);
  }
}
