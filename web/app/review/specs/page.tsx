import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { aiGet } from "@/lib/ai-service";
import { requireAdmin } from "@/lib/session";
import type { SpecsDetail, SpecsReview } from "@/lib/specs";
import { languageName, uploadTitle } from "@/lib/uploads";
import { ReviewBar } from "../review-bar";
import { SpecsEditor } from "./specs-editor";

export const metadata: Metadata = { title: "Check specs | Synth KB" };

export default function SpecsPage({ searchParams }: PageProps<"/review/specs">) {
  return (
    <main className="flex grow flex-col">
      <Suspense fallback={<p className="px-6 py-8">Loading…</p>}>
        <Specs searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const states = {
  ready: "Ready to check",
  extracting: "Being read",
  failed: "Could not be read",
  not_started: "Not read yet",
};

async function Specs({ searchParams }: Pick<PageProps<"/review/specs">, "searchParams">) {
  const user = await requireAdmin("/review/specs");
  const { document } = await searchParams;
  const list = await aiGet<SpecsReview[]>(user, "/specs");
  const chosen = typeof document === "string" && /^\d{1,15}$/.test(document) ? document : undefined;
  const id = chosen ?? list?.at(0)?.document.id;
  const detail = id ? await aiGet<SpecsDetail>(user, `/documents/${id}/specs`) : undefined;

  return (
    <>
      <ReviewBar user={user} current="specs" />
      {!list || detail === null ? (
        <p role="alert" className="px-6 py-8">
          These specs are unavailable. Check that the AI service is running and the manual is
          published.
        </p>
      ) : (
        <div className="mx-auto grid w-full max-w-[1400px] grow lg:grid-cols-[230px_minmax(0,1fr)]">
          <nav aria-label="Manuals" className="border-line lg:border-r">
            {list.length === 0 && <p className="px-6 py-6 lg:px-5">Nothing left to check.</p>}
            <ul>
              {list.map((row) => (
                <li key={row.document.id} className="border-b border-line">
                  <Link
                    href={`/review/specs?document=${row.document.id}`}
                    aria-current={row.document.id === detail?.document.id ? "true" : undefined}
                    className="flex flex-col gap-0.5 px-6 py-4 text-label hover:bg-desk aria-[current=true]:bg-panel lg:px-5"
                  >
                    <span className="text-[17px] font-bold wrap-anywhere">
                      {uploadTitle(row.document)}
                    </span>
                    <span>{states[row.state]}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          {detail && (
            <SpecsEditor
              // A new draft arrives when the state changes, and replaces the form.
              key={`${detail.document.id} ${detail.state}`}
              detail={detail}
              title={uploadTitle(detail.document)}
              facts={[languageName(detail.document.language), detail.document.revision]
                .filter(Boolean)
                .join(", ")}
            />
          )}
        </div>
      )}
    </>
  );
}
