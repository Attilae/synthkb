import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { linkClass, outlineButtonClass } from "@/components/styles";
import { aiGet } from "@/lib/ai-service";
import { requireAdmin } from "@/lib/session";
import {
  type Item,
  languageName,
  type Submission,
  uploadTitle,
} from "@/lib/uploads";
import { userNames } from "@/lib/users";
import { Decision, Retry, Withdraw } from "./decision";
import { PdfFrame } from "./pdf-frame";
import { ReviewBar, reviewTabs } from "./review-bar";
import { ReviewList } from "./review-list";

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

const PAGE = 50;

type SubmissionPage = { submissions: Submission[]; next_after: number | null };

const digits = (value: string | string[] | undefined) =>
  typeof value === "string" && /^\d{1,15}$/.test(value) ? value : undefined;

function link(params: Record<string, string | number | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, String(value));
  return `/review?${query}`;
}

const pageLink = `${linkClass} inline-flex min-h-11 items-center`;

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

async function Review({ searchParams }: Pick<PageProps<"/review">, "searchParams">) {
  const user = await requireAdmin();
  const params = await searchParams;
  const status = reviewTabs.find(([key]) => key === params.status)?.[0] ?? "pending_review";
  const after = digits(params.after);
  const [page, items] = await Promise.all([
    aiGet<SubmissionPage>(user, `/submissions?status=${status}&limit=${PAGE}${after ? `&after=${after}` : ""}`),
    aiGet<Item[]>(user, "/items"),
  ]);
  if (!page || !items) {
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

  return (
    <>
      <ReviewBar user={user} current={status} />
      <div className="mx-auto grid w-full max-w-[1400px] grow lg:grid-cols-[250px_minmax(0,1fr)_340px]">
        <ReviewList
          label="Uploads"
          count={submissions.length}
          empty="Nothing here."
          footer={
            (after || page.next_after !== null) && (
              <p className="flex flex-col items-start px-6 py-2 lg:px-5">
                {page.next_after !== null && (
                  <Link href={link({ status, after: page.next_after })} className={pageLink}>
                    Next {PAGE}
                  </Link>
                )}
                {after && (
                  <Link href={link({ status })} className={pageLink}>
                    Back to the first {PAGE}
                  </Link>
                )}
              </p>
            )
          }
        >
          {submissions.map((submission) => (
            <li key={submission.id} className="border-b border-line">
              <Link
                href={link({ status, after, id: submission.id })}
                aria-current={submission === current ? "true" : undefined}
                className="flex flex-col gap-0.5 px-6 py-4 text-label hover:bg-desk aria-[current=true]:bg-panel lg:px-5"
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
        </ReviewList>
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
  published: "Published. It can be searched, and its specs are under Specs.",
  failed: "Approved, but preparing it for search failed.",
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
        <PdfFrame src={file} title={`PDF: ${title}`} className="h-[70vh] grow" />
        <a
          href={file}
          target="_blank"
          className={`${outlineButtonClass} self-start`}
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
            documentId={document.id}
            itemId={document.item?.id ?? null}
            items={items}
          />
        ) : (
          <div
            className={`flex flex-col items-start gap-3 rounded-md p-4 ${["rejected", "failed", "withdrawn"].includes(document.status) ? "bg-danger-pale" : "bg-action-pale"}`}
          >
            <p className="font-semibold wrap-anywhere">
              {outcomes[document.status] ??
                `${document.status === "withdrawn" ? "Withdrawn" : "Rejected"}: ${submission.reason}`}
            </p>
            {document.status === "failed" && (
              <Retry submissionId={submission.id} documentId={document.id} />
            )}
          </div>
        )}
        {submission.status !== "pending_review" && (
          <Link
            href={`/review/manuals/${document.id}`}
            className={`${outlineButtonClass} self-start`}
          >
            {["rejected", "withdrawn"].includes(document.status)
              ? "Delete this manual"
              : "Edit or delete this manual"}
          </Link>
        )}
        {submission.status === "approved" && document.status !== "withdrawn" && (
          <Withdraw submissionId={submission.id} documentId={document.id} />
        )}
      </section>
    </>
  );
}
