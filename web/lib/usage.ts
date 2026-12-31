// The shape ai/src/synthkb/usage.py returns.

export type ExpenseKind = "answer" | "visitor_answer" | "specs" | "details" | "research" | "patches" | "web_research" | "assistant_search";

export type UsageDay = {
  date: string;
  costs: Record<ExpenseKind, number>;
  answered: number;
  not_found: number;
  failed: number;
};

type Limit = { spent: number; limit: number };
type Askers = { people: number; questions: number };

export type Usage = {
  everyone: Limit;
  visitors_limit: Limit;
  web_limit: Limit;
  days: UsageDay[];
  kinds: { kind: ExpenseKind; calls: number; cost: number }[];
  models: { model: string; questions: number; cost: number; median_ms: number | null }[];
  accounts: Askers;
  visitors: Askers;
  helpful: number;
  not_helpful: number;
  uploads: number;
  requests: number;
};

export const periods = ["7", "30", "90"] as const;

/** An answer costs less than a tenth of a cent, so small amounts keep four decimals. */
export function dollars(amount: number): string {
  if (amount === 0) return "$0";
  if (amount < 0.0001) return "under $0.0001";
  return `$${amount.toFixed(amount < 1 ? 4 : 2)}`;
}

/** Round values from 0 to at least `max`, for the scale of a chart. */
export function scale(max: number, whole = false): number[] {
  if (max <= 0) return [0];
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  let step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough * 0.999)!;
  if (whole) step = Math.max(1, Math.round(step));
  const count = Math.ceil(max / step - 0.001);
  return Array.from({ length: count + 1 }, (_, n) => Number((n * step).toPrecision(12)));
}
