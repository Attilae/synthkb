import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { linkClass } from "@/components/styles";
import { aiGet } from "@/lib/ai-service";
import { requireAdmin } from "@/lib/session";
import {
  type Item,
  languageName,
  type Submission,
  type SubmissionStatus,
  uploadTitle,
} from "@/lib/uploads";
import { userNames } from "@/lib/users";
import { Decision, Retry } from "./decision";

export const metadata: Metadata = { title: "Review uploads | Synth KB" };

export default function ReviewPage({ searchParams }: PageProps<"/review">) {
  return (
    <main className="flex grow flex-col">
      <Suspense fallback={<p className="px-6 py-8">Loading…</p>}>
        <Review searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

type Page = { submissions: Submission[]; next_after: number | null };

const tabs: [SubmissionStatus, string][] = [
  ["pending_review", "Waiting"],
  ["approved", "Approved"],
  ["rejected", "Rejected"],
];

const digits = (value: string | string[] | undefined) =>
  typeof value === "string" && /^\d{1,15}$/.test(value) ? value : undefined;

function link(params: Record<string, string | number | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, String(value));
  return `/review?${query}`;
}

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

async function Review({ searchParams }: Pick<PageProps<"/review">, "searchParams">) {
  const user = await requireAdmin();
  const params = await searchParams;
  const status = tabs.find(([key]) => key === params.status)?.[0] ?? "pending_review";
  const after = digits(params.after);
  const [page, waiting, items] = await Promise.all([
    aiGet<Page>(user, `/submissions?status=${status}&limit=50${after ? `&after=${after}` : ""}`),
    aiGet<Page>(user, "/submissions?limit=100"),
    aiGet<Item[]>(user, "/items"),
  ]);
  if (!page || !waiting || !items) {
    return (
      <p role="alert" className="px-6 py-8">
        The review queue is unavailable. Check that the AI service is running.
      </p>
    );
  }
  const { submissions } = page;
  const current =
    submissions.find(({ id }) => String(id) === digits(params.id)) ?? submissions.at(0);
  const names = await userNames(submissions.map((submission) => submission.submitted_by));
  const count = `${waiting.submissions.length}${waiting.next_after === null ? "" : "+"}`;

  return (
    <>
      <div className="bg-foreground text-background">
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-x-8 gap-y-3 px-6 py-4">
          <h1 className="heading text-3xl">Review uploads</h1>
          <nav aria-label="Status" className="flex flex-wrap gap-2">
            {tabs.map(([key, label]) => (
              <Link
                key={key}
                href={link({ status: key })}
                aria-current={key === status ? "page" : undefined}
                className="inline-flex min-h-11 items-center rounded-md border-[1.5px] border-[#8b8f96] px-4 text-[15px] font-semibold aria-[current=page]:border-panel aria-[current=page]:bg-panel aria-[current=page]:text-foreground"
              >
                {key === "pending_review" ? `${label} (${count})` : label}
              </Link>
            ))}
          </nav>
        </div>
      </div>
      <div className="mx-auto grid w-full max-w-[1400px] grow lg:grid-cols-[250px_minmax(0,1fr)_340px]">
        <nav aria-label="Uploads" className="border-line lg:border-r">
          {submissions.length === 0 && <p className="px-6 py-6">Nothing here.</p>}
          <ul>
            {submissions.map((submission) => (
              <li key={submission.id} className="border-b border-line">
                <Link
                  href={link({ status, after, id: submission.id })}
                  aria-current={submission === current ? "true" : undefined}
                  className="flex flex-col gap-0.5 px-6 py-4 text-[15px] hover:bg-desk aria-[current=true]:bg-panel lg:px-5"
                >
                  <span className="text-[17px] font-bold wrap-anywhere">
                    {uploadTitle(submission.document)}
                  </span>
                  <span>
                    {submission.document.status === "failed"
                      ? "Failed, needs a retry"
                      : `${names.get(submission.submitted_by) ?? "Unknown user"}, ${day.format(new Date(submission.created_at))}`}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {page.next_after !== null && (
            <Link
              href={link({ status, after: page.next_after })}
              className={`${linkClass} inline-flex min-h-11 items-center px-6 lg:px-5`}
            >
              Show more
            </Link>
          )}
        </nav>
        {current && (
          <Selected
            key={current.id}
            submission={current}
            sender={names.get(current.submitted_by) ?? "Unknown user"}
            items={items}
          />
        )}
      </div>
    </>
  );
}

const outcomes: Partial<Record<Submission["document"]["status"], string>> = {
  approved: "Approved. The manual is waiting to be prepared for search.",
  processing: "Approved. The manual is being prepared for search.",
  published: "Published. It can be searched.",
  failed: "Approved, but preparing it for search failed.",
  withdrawn: "Withdrawn. It can no longer be searched.",
};

function Selected({
  submission,
  sender,
  items,
}: {
  submission: Submission;
  sender: string;
  items: Item[];
}) {
  const { document } = submission;
  const title = uploadTitle(document);
  const file = `/api/documents/${document.id}/file`;
  const facts = [languageName(document.language), document.revision].filter(Boolean).join(", ");
  return (
    <>
      <section aria-label="Manual" className="flex flex-col gap-2 bg-desk p-4">
        <iframe
          src={file}
          title={`PDF: ${title}`}
          className="h-[70vh] min-h-96 w-full grow bg-background"
        />
        <a
          href={file}
          target="_blank"
          className={`${linkClass} inline-flex min-h-11 items-center self-start`}
        >
          Open the PDF in a new tab
        </a>
      </section>
      <section aria-label="Decision" className="flex flex-col gap-5 p-6">
        <div className="flex flex-col gap-1.5">
          <h2 className="heading text-2xl wrap-anywhere">{title}</h2>
          <p>
            Sent by {sender}, {day.format(new Date(submission.created_at))}
          </p>
          <p>{facts}</p>
          {document.file_name && document.item && (
            <p className="wrap-anywhere">File: {document.file_name}</p>
          )}
          {document.source_url && (
            <p className="wrap-anywhere">
              Source:{" "}
              <a
                href={document.source_url}
                target="_blank"
                rel="noreferrer"
                className={linkClass}
              >
                {document.source_url}
              </a>
            </p>
          )}
          {document.rights_note && (
            <p className="wrap-anywhere">Rights: {document.rights_note}</p>
          )}
        </div>
        {submission.status === "pending_review" ? (
          <Decision
            submissionId={submission.id}
            itemId={document.item?.id ?? null}
            items={items}
          />
        ) : (
          <div
            className={`flex flex-col items-start gap-3 rounded-md p-4 ${document.status === "rejected" || document.status === "failed" ? "bg-danger-pale" : "bg-action-pale"}`}
          >
            <p className="font-semibold wrap-anywhere">
              {outcomes[document.status] ?? `Rejected: ${submission.reason}`}
            </p>
            {document.status === "failed" && (
              <Retry submissionId={submission.id} documentId={document.id} />
            )}
          </div>
        )}
      </section>
    </>
  );
}
