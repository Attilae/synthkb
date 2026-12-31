import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { aiGet } from "@/lib/ai-service";
import { signInPath } from "@/lib/next-path";
import { type RunSummary, statusLabels } from "@/lib/research";
import { getCurrentUser } from "@/lib/session";
import { StartForm } from "./start-form";

export const metadata: Metadata = { title: "Research | Synth KB" };

export default function ResearchPage() {
  return (
    <main className="flex grow flex-col">
      <div className="bg-panel">
        <div className="mx-auto w-full max-w-[1400px] px-6 py-9">
          <h1 className="heading text-4xl sm:text-5xl">Will it fit your rack?</h1>
          <p className="mt-3 mb-6 max-w-[60ch] text-lg">
            Name your modules and the size or power of your case. An AI agent looks the numbers up
            in the manuals, and asks you before it uses one that nobody has checked. Ask it other
            questions too: if the manuals don’t say, it searches the web.
          </p>
          {/* As tall as the form, so that nothing moves when it arrives. */}
          <div className="min-h-40 sm:min-h-22">
            <Suspense>
              <Ask />
            </Suspense>
          </div>
        </div>
      </div>
      <Suspense>
        <Runs />
      </Suspense>
    </main>
  );
}

async function Ask() {
  if (await getCurrentUser()) return <StartForm />;
  return (
    <p>
      <Link href={signInPath("/research")} className="font-semibold underline underline-offset-4">
        Sign in
      </Link>{" "}
      to start. It costs more than an ordinary question, so it needs an account.
    </p>
  );
}

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

async function Runs() {
  const user = await getCurrentUser();
  if (!user) return null;
  const runs = await aiGet<RunSummary[]>(user, "/research");
  return (
    <section
      aria-labelledby="own-runs"
      className="mx-auto w-full max-w-[1400px] px-6 py-9"
    >
      <h2 id="own-runs" className="heading border-b-2 pb-3 text-2xl">
        Asked before
      </h2>
      {!runs && (
        <p role="alert" className="py-4">
          The list is unavailable right now. Try again in a moment.
        </p>
      )}
      {runs?.length === 0 && <p className="py-4">Nothing yet. What you ask appears here.</p>}
      <ul>
        {runs?.map(({ id, question, status, title, created_at }) => (
          <li key={id} className="border-b border-line py-4">
            <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1.5">
              <Link
                href={`/research/${id}`}
                className="min-w-0 text-lg font-bold underline-offset-4 wrap-anywhere hover:underline pointer-coarse:py-2"
              >
                {question}
              </Link>
              {status === "waiting" && (
                <span className="rounded bg-panel px-2.5 py-0.5 text-label font-semibold">
                  {statusLabels.waiting}
                </span>
              )}
            </div>
            <p className="text-muted">
              {status !== "waiting" && `${title ?? statusLabels[status]}, `}
              {day.format(new Date(created_at))}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
