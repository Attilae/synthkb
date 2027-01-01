import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { buttonClass } from "@/components/styles";
import { aiGet } from "@/lib/ai-service";
import { signInPath } from "@/lib/next-path";
import type { RackSummary } from "@/lib/racks";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = {
  title: "Plan your rack | Synth KB",
  description:
    "See whether your Eurorack modules fit your case and power supply, with numbers from the makers' manuals.",
};

export default function RacksPage() {
  return (
    <main className="flex grow flex-col">
      <div className="bg-panel">
        <div className="mx-auto w-full max-w-[1400px] px-6 py-9">
          <h1 className="heading text-4xl sm:text-5xl">Plan your rack</h1>
          <p className="mt-3 mb-6 max-w-[60ch] text-lg">
            Pick your modules and see at once whether they fit your case and power supply. Save the
            rack to ask about its manuals and to get ideas for patches.
          </p>
          <Link href="/racks/new" className={buttonClass}>
            Plan a new rack
          </Link>
        </div>
      </div>
      <Suspense>
        <Racks />
      </Suspense>
    </main>
  );
}

async function Racks() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <p className="mx-auto w-full max-w-[1400px] px-6 py-9">
        <Link href={signInPath("/racks")} className="font-semibold underline underline-offset-4">
          Sign in
        </Link>{" "}
        to see the racks you saved. Planning one works without an account.
      </p>
    );
  }
  const racks = await aiGet<RackSummary[]>(user, "/racks");
  return (
    <section aria-labelledby="own-racks" className="mx-auto w-full max-w-[1400px] px-6 py-9">
      <h2 id="own-racks" className="heading border-b-2 pb-3 text-2xl">
        Your racks
      </h2>
      {!racks && (
        <p role="alert" className="py-4">
          The list is unavailable right now. Try again in a moment.
        </p>
      )}
      {racks?.length === 0 && <p className="py-4">Nothing yet. The racks you save appear here.</p>}
      <ul>
        {racks?.map(({ id, name, modules }) => (
          <li
            key={id}
            className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 border-b border-line py-4"
          >
            <Link
              href={`/racks/${id}`}
              className="min-w-0 text-lg font-bold underline-offset-4 wrap-anywhere hover:underline pointer-coarse:py-2"
            >
              {name}
            </Link>
            <span className="text-muted">{modules === 1 ? "1 module" : `${modules} modules`}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
