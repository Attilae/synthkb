import Link from "next/link";
import { aiGet } from "@/lib/ai-service";
import type { CurrentUser } from "@/lib/session";
import type { RequestBoard } from "@/lib/requests";
import type { SpecsReview } from "@/lib/specs";
import type { Submission, SubmissionStatus } from "@/lib/uploads";

export const reviewTabs: [SubmissionStatus, string][] = [
  ["pending_review", "Waiting"],
  ["approved", "Approved"],
  ["rejected", "Rejected"],
];

const titles = {
  manual: "Manage manual",
  specs: "Check specs",
  requests: "Review requests",
  people: "Invite people",
  usage: "Costs and usage",
};

/** The title and tabs of the review pages, with how much is left to do. */
export async function ReviewBar({
  user,
  current,
}: {
  user: CurrentUser;
  current: SubmissionStatus | keyof typeof titles;
}) {
  const [waiting, specs, requests, spending] = await Promise.all([
    aiGet<{ submissions: Submission[] }>(user, "/submissions?limit=100"),
    aiGet<SpecsReview[]>(user, "/specs"),
    aiGet<RequestBoard>(user, "/requests?limit=100"),
    aiGet<{ spent: number; limit: number }>(user, "/spending"),
  ]);
  const count = (rows?: unknown[]) =>
    rows ? ` (${rows.length}${rows.length === 100 ? "+" : ""})` : "";
  const links = [
    ...reviewTabs.map(([status, label]) => ({
      key: status,
      href: `/review?status=${status}`,
      label: status === "pending_review" ? label + count(waiting?.submissions) : label,
    })),
    { key: "specs", href: "/review/specs", label: `Specs${count(specs ?? undefined)}` },
    {
      key: "requests",
      href: "/review/requests",
      label: `Requests${count(requests?.active.filter(({ status }) => status === "open"))}`,
    },
    { key: "people", href: "/review/people", label: "People" },
    { key: "usage", href: "/review/usage", label: "Usage" },
  ];
  return (
    <div className="bg-foreground text-background [--focus-ring:var(--color-panel)]">
      <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-x-8 gap-y-3 px-6 py-4">
        <h1 className="heading text-3xl">{titles[current as keyof typeof titles] ?? "Review uploads"}</h1>
        <nav aria-label="Status" className="flex flex-wrap gap-2">
          {links.map(({ key, href, label }) => (
            <Link
              key={key}
              href={href}
              aria-current={key === current ? "page" : undefined}
              className="inline-flex min-h-11 items-center rounded-md border-[1.5px] border-control-dark px-4 text-label font-semibold aria-[current=page]:border-panel aria-[current=page]:bg-panel aria-[current=page]:text-foreground"
            >
              {label}
            </Link>
          ))}
        </nav>
        {spending && current !== "usage" && (
          <p className="w-full text-label">
            AI costs in the last 24 hours: ${spending.spent.toFixed(2)} of $
            {spending.limit.toFixed(2)}
            {spending.spent > spending.limit * 0.8 && ". Answers stop at the limit."}
          </p>
        )}
      </div>
    </div>
  );
}
