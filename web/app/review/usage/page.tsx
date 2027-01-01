import type { Metadata } from "next";
import Link from "next/link";
import { type ReactNode, Suspense } from "react";
import { aiGet } from "@/lib/ai-service";
import { requireAdmin } from "@/lib/session";
import { dollars, type ExpenseKind, periods, type Usage } from "@/lib/usage";
import { ReviewBar } from "../review-bar";
import { DayChart } from "./day-chart";

export const metadata: Metadata = { title: "Costs and usage | Synth KB" };

export default function UsagePage({ searchParams }: PageProps<"/review/usage">) {
  return (
    <main className="flex grow flex-col">
      <Suspense fallback={<p className="px-6 py-8">Loading…</p>}>
        <Dashboard searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

// Checked for colour blindness in this order. Keep the order, and the tables below the
// charts: green, yellow and pink are faint on white.
const kinds: [ExpenseKind, string, string][] = [
  ["answer", "Account answers", "#1d3fd1"],
  ["visitor_answer", "Visitor answers", "#eb6834"],
  ["specs", "Specs", "#1baf7a"],
  ["details", "Upload forms", "#eda100"],
  ["research", "Research agent", "#e87ba4"],
  ["patches", "Patch suggestions", "#008300"],
  ["web_research", "Web research", "#4a3aa7"],
  ["assistant_search", "Assistant searches", "#e34948"],
];

const outcomes = [
  ["answered", "Answered", "var(--color-action)"],
  ["not_found", "Not in the manuals", "var(--color-control-dark)"],
  ["failed", "Failed", "var(--color-danger)"],
] as const;

const share = (part: number, whole: number) =>
  whole ? `${Math.round((part / whole) * 100)}%` : "–";
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

function Stat({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <div className="border-t-2 pt-3">
      <dt className="text-label font-semibold">{label}</dt>
      <dd className="mt-1 text-3xl font-bold">{value}</dd>
      <dd className="mt-1 text-label text-muted">{children}</dd>
    </div>
  );
}

function LimitMeter({
  label,
  spent,
  limit,
  full,
}: {
  label: string;
  spent: number;
  limit: number;
  full: string;
}) {
  const near = spent > limit * 0.8;
  return (
    <div>
      <p className="flex flex-wrap justify-between gap-x-4 text-label">
        <span className="font-semibold">{label}</span>
        <span>
          {dollars(spent)} of ${limit.toFixed(2)}
        </span>
      </p>
      <div
        aria-hidden
        className={`mt-2 h-2 overflow-hidden rounded-full ${near ? "bg-danger-pale" : "bg-action-pale"}`}
      >
        <div
          className={`h-full rounded-full ${near ? "bg-danger" : "bg-action"}`}
          style={{ width: `${limit > 0 ? Math.min(100, (spent / limit) * 100) : 100}%` }}
        />
      </div>
      {near && <p className="mt-2 text-label font-semibold text-danger-dark">{full}</p>}
    </div>
  );
}

function Table({ title, head, rows }: { title: string; head: string[]; rows: string[][] }) {
  return (
    <section className="min-w-0">
      <h2 className="heading border-b-2 pb-3 text-2xl">{title}</h2>
      {rows.length === 0 ? (
        <p className="py-4">Nothing in this period.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-label">
            <thead>
              <tr>
                {head.map((name) => (
                  <th
                    key={name}
                    scope="col"
                    className="py-3 pl-4 text-right font-semibold first:pl-0 first:text-left"
                  >
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([name, ...values]) => (
                <tr key={name}>
                  <th
                    scope="row"
                    className="border-t border-line py-3 text-left font-normal wrap-anywhere"
                  >
                    {name}
                  </th>
                  {values.map((value, n) => (
                    <td
                      key={head[n + 1]}
                      className="border-t border-line py-3 pl-4 text-right whitespace-nowrap tabular-nums"
                    >
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

async function Dashboard({ searchParams }: Pick<PageProps<"/review/usage">, "searchParams">) {
  const user = await requireAdmin("/review/usage");
  const params = await searchParams;
  const period = periods.find((days) => days === params.days) ?? "30";
  const usage = await aiGet<Usage>(user, `/usage?days=${period}`);
  if (!usage) {
    return (
      <>
        <ReviewBar user={user} current="usage" />
        <p role="alert" className="px-6 py-8">
          The numbers are unavailable. Check that the AI service is running.
        </p>
      </>
    );
  }

  const { days, accounts, visitors, helpful, not_helpful } = usage;
  const dates = days.map(({ date }) => date);
  const cost = usage.kinds.reduce((sum, row) => sum + row.cost, 0);
  const questions = accounts.questions + visitors.questions;
  const answered = days.reduce((sum, row) => sum + row.answered, 0);
  const kindName = Object.fromEntries(kinds);
  return (
    <>
      <ReviewBar user={user} current="usage" />
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-10 px-6 py-8">
        <section aria-labelledby="limits">
          <h2 id="limits" className="heading text-2xl">
            Last 24 hours
          </h2>
          <div className="mt-4 grid gap-x-10 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
            <LimitMeter
              label="Everyone"
              {...usage.everyone}
              full="Close to the limit. At the limit, answers and spec reading stop."
            />
            <LimitMeter
              label="Visitors without an account"
              {...usage.visitors_limit}
              full="Close to the limit. At the limit, visitors are asked to sign in."
            />
            <LimitMeter
              label="Web research"
              {...usage.web_limit}
              full="Close to the limit. At the limit, research only reads the manuals."
            />
          </div>
        </section>

        <nav aria-label="Period" className="flex flex-wrap gap-2">
          {periods.map((days) => (
            <Link
              key={days}
              href={`/review/usage?days=${days}`}
              aria-current={days === period ? "page" : undefined}
              className="inline-flex min-h-11 items-center rounded-md border-[1.5px] border-control px-4 text-label font-semibold aria-[current=page]:border-foreground aria-[current=page]:bg-foreground aria-[current=page]:text-background"
            >
              {days} days
            </Link>
          ))}
        </nav>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-6 sm:gap-x-10 lg:grid-cols-4">
          <Stat label="Cost" value={dollars(cost)}>
            {plural(usage.kinds.reduce((sum, { calls }) => sum + calls, 0), "paid task")}
          </Stat>
          <Stat label="Questions" value={String(questions)}>
            {accounts.questions} from {plural(accounts.people, "account")}, {visitors.questions}{" "}
            from {plural(visitors.people, "visitor")}
          </Stat>
          <Stat label="Answered" value={share(answered, questions)}>
            {helpful + not_helpful === 0
              ? "Nobody rated an answer"
              : `Rated helpful ${helpful} of ${plural(helpful + not_helpful, "time")}`}
          </Stat>
          <Stat label="Uploads" value={String(usage.uploads)}>
            {plural(usage.requests, "new request")} for manuals
          </Stat>
        </dl>

        <div className="grid gap-10 lg:grid-cols-2">
          <DayChart
            title="Cost per day"
            unit="dollars"
            dates={dates}
            series={kinds.map(([kind, name, color]) => ({
              name,
              color,
              values: days.map(({ costs }) => costs[kind]),
            }))}
            empty="Nothing was spent in this period."
          />
          <DayChart
            title="Questions per day"
            unit="questions"
            dates={dates}
            series={outcomes.map(([key, name, color]) => ({
              name,
              color,
              values: days.map((row) => row[key]),
            }))}
            empty="Nobody asked anything in this period."
          />
          <Table
            title="Cost by task"
            head={["Task", "Times", "Average", "Cost"]}
            rows={usage.kinds.map(({ kind, calls, cost }) => [
              kindName[kind],
              String(calls),
              calls ? dollars(cost / calls) : "–",
              dollars(cost),
            ])}
          />
          <Table
            title="Models that answered"
            head={["Model", "Questions", "Typical time", "Average"]}
            rows={usage.models.map(({ model, questions, cost, median_ms }) => [
              model,
              String(questions),
              median_ms === null ? "–" : `${(median_ms / 1000).toFixed(1)} s`,
              dollars(cost / questions),
            ])}
          />
        </div>
        <p className="max-w-[75ch] text-label text-muted">
          Days are in UTC. Costs include an estimate for sorting the passages of each answer, and
          the expected cost where a call failed. The model averages leave that estimate out. Making
          manuals and questions searchable is only counted for assistants; it costs less than a
          cent per manual.
        </p>
      </div>
    </>
  );
}
