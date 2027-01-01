// The shapes ai/src/synthkb/research_runs.py and web_research.py return, and how they read on a page.

import { type CitedManual, MAX_QUESTION, type Point } from "./answers";

export type RunStatus =
  | "running"
  | "waiting"
  | "paused"
  | "answered"
  | "not_found"
  | "failed"
  | "expired"
  | "withdrawn";

export type SpecField =
  | "hp"
  | "current_plus_12v_ma"
  | "current_minus_12v_ma"
  | "current_plus_5v_ma";

/** A value the agent read in a manual. Nobody has checked it. */
export type Proposal = {
  call_id: string;
  item_id: number;
  item: string;
  field: SpecField;
  value: number;
  document_id: number;
  page: number;
  quote: string;
};

export type Decided = Proposal & { use: boolean; corrected: boolean };

export type Step = { tool: string; text: string | null; item: string | null };

type Check = {
  status: "fits" | "does_not_fit" | "unknown" | "not_checked";
  used: number;
  available: number | null;
  not_stated: string[];
};

type Cited = { value: number; page: number };

export type RackReport = {
  width_hp: Check & { rows: string[][] | null };
  power_ma: (Check & { rail: "+12V" | "-12V" | "+5V" })[];
  modules: ({
    item_id: number;
    name: string;
    quantity: number;
    document_id: number | null;
  } & Record<SpecField, Cited | null>)[];
};

/** A statement from the web. Code checked its quotes, but nobody checked the pages. */
export type WebPoint = {
  text: string;
  citations: { url: string; title: string; quote: string }[];
};

export type RunSummary = {
  id: number;
  question: string;
  created_at: string;
  status: RunStatus;
  title: string | null;
};

export type Run = RunSummary & {
  log: Step[];
  pending: Proposal[];
  decided: Decided[];
  points: Point[];
  /** Instead of points, when only the web had the answer. */
  web_points: WebPoint[];
  report: RackReport | null;
  documents: CitedManual[];
  can_continue: boolean;
};

export const statusLabels: Record<RunStatus, string> = {
  running: "Working on it",
  waiting: "Needs you",
  paused: "Stopped partway",
  answered: "Finished",
  not_found: "Not in the manuals",
  failed: "No answer",
  expired: "Expired",
  withdrawn: "No longer available",
};

export const specNames: Record<SpecField, string> = {
  hp: "Width",
  current_plus_12v_ma: "Current at +12V",
  current_minus_12v_ma: "Current at -12V",
  current_plus_5v_ma: "Current at +5V",
};

export const specUnit = (field: SpecField) => (field === "hp" ? "HP" : "mA");

/** The manuals had no answer, so the agent went on to the web. */
export const searchedWeb = ({ log }: Pick<Run, "log">) =>
  log.some(({ tool }) => tool === "plan_web");

/** What the agent did in one step. */
export function stepText({ tool, text, item }: Step): string {
  switch (tool) {
    case "find_items":
      return text ? `Looked for ${text}` : "Looked for a product";
    case "get_specs":
      return `Read the checked specs${item ? ` of ${item}` : ""}`;
    case "search_manuals":
      return `Searched ${item ? `the ${item} manual` : "all manuals"}${text ? `: ${text}` : ""}`;
    case "check_rack":
      return "Added up the modules";
    case "propose_spec":
      return `Found a value${item ? ` for ${item}` : ""} that needs your approval`;
    case "answer":
      return "Put the answer together";
    case "plan_web":
      return "Found no answer in the manuals, and planned what to look for on the web";
    case "search_web":
      return `Searched the web${text ? `: ${text}` : ""}`;
    case "write_report":
      return "Wrote a report from the pages it found";
    case "no_report":
      return "Could not back up a report with the pages it found";
    case "approve_report":
      return "A second model reviewed the report and found no problems";
    case "refuse_report":
      return "A second model reviewed the report and refused it";
    default:
      return "Tried something that did not work";
  }
}

export type CheckRow = {
  name: string;
  unit: "HP" | "mA";
  check: Check;
  modules: {
    name: string;
    quantity: number;
    cited: Cited | null;
    documentId: number | null;
    /** Not checked by an admin: the person asking said it may be used. */
    approved: boolean;
  }[];
};

/** The checks with a limit, or every total when there is none or `everything` is asked for. */
export function checkRows(
  report: RackReport,
  decided: Decided[] = [],
  everything = false,
): CheckRow[] {
  const fields = { "+12V": "current_plus_12v_ma", "-12V": "current_minus_12v_ma", "+5V": "current_plus_5v_ma" } as const;
  const all: [SpecField, Check][] = [
    ["hp", report.width_hp],
    ...report.power_ma.map((check): [SpecField, Check] => [fields[check.rail], check]),
  ];
  const limited = all.filter(([, { status }]) => status !== "not_checked");
  return (limited.length && !everything ? limited : all).map(([field, check]) => ({
    name: specNames[field],
    unit: specUnit(field),
    check,
    modules: report.modules.map((module) => {
      // Admins' values come from the manual of the module, approved ones from the proposal.
      const approved = decided.find(
        (row) => row.use && row.item_id === module.item_id && row.field === field,
      );
      return {
        name: module.name,
        quantity: module.quantity,
        cited: module[field],
        documentId: approved ? approved.document_id : module.document_id,
        approved: approved !== undefined,
      };
    }),
  }));
}

export function checkLabel({ status }: Check): string {
  return {
    fits: "Fits",
    does_not_fit: "Does not fit",
    unknown: "Not certain",
    not_checked: "No limit given",
  }[status];
}

/** Why something was refused, from the error code the AI service sent. */
export function researchError(code: string): string {
  switch (code) {
    case "daily_limit":
      return "You have started 10 of these in the last 24 hours, which is the limit. Try again later.";
    case "already_running":
      return "Another question of yours is still being worked on. Wait until it is finished.";
    case "spending_limit":
      return "Synth KB has reached its limit for answers today. Nothing is lost, so try again later.";
    case "status_422":
      return `Write a question of 3 to ${MAX_QUESTION} characters.`;
    case "whole_number":
      return "A width in HP is a whole number.";
    case "not_waiting":
    case "not_paused":
      return "This has changed in the meantime. Reload the page to see where it is.";
    case "too_many_tries":
      return "This has stopped too often to go on. Ask your question again.";
    default:
      return "This isn't working right now. Try again in a moment.";
  }
}
