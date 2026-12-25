import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { type ReactNode, Suspense } from "react";
import { PictureForm } from "@/app/items/[id]/picture-form";
import { Live } from "@/app/research/[id]/live";
import { outlineButtonClass, tapLinkClass } from "@/components/styles";
import { aiGet, tryAiFetch } from "@/lib/ai-service";
import type { ManualDetail } from "@/lib/manuals";
import { requireAdmin } from "@/lib/session";
import { type DocumentStatus, type Item, uploadTitle } from "@/lib/uploads";
import { PdfFrame } from "../../pdf-frame";
import { ReviewBar } from "../../review-bar";
import { DeleteForm, DetailsForm, SplitForm } from "./forms";

export const metadata: Metadata = { title: "Manage manual | Synth KB" };

export default function Page({ params }: PageProps<"/review/manuals/[id]">) {
  return (
    <main className="flex grow flex-col">
      <Suspense fallback={<p className="px-6 py-8">Loading…</p>}>
        <Manual params={params} />
      </Suspense>
    </main>
  );
}

const statuses: Record<DocumentStatus, string> = {
  pending_review: "Waiting for review.",
  approved: "Waiting to be prepared for search.",
  processing: "Being prepared for search.",
  published: "Published.",
  failed: "Preparing it for search failed.",
  rejected: "Rejected. Only its file is left.",
  withdrawn: "Withdrawn. Only its file is left.",
};

async function Manual({ params }: Pick<PageProps<"/review/manuals/[id]">, "params">) {
  const { id } = await params;
  if (!/^\d{1,15}$/.test(id)) notFound();
  const user = await requireAdmin(`/review/manuals/${id}`);
  const [response, items] = await Promise.all([
    tryAiFetch(user, `/documents/${id}`),
    aiGet<Item[]>(user, "/items"),
  ]);
  if (response?.status === 404) notFound();
  const manual: ManualDetail | null = response?.ok ? await response.json() : null;
  if (!manual || !items) {
    return (
      <p role="alert" className="px-6 py-8">
        This manual is unavailable. Check that the AI service is running.
      </p>
    );
  }
  const { document, preparing } = manual;
  const { item, status } = document;
  const title = uploadTitle(document);
  const file = `/api/documents/${document.id}/file`;
  const inactive = status === "rejected" || status === "withdrawn";

  return (
    <>
      <ReviewBar user={user} current="manual" />
      <div className="mx-auto grid w-full max-w-[1400px] grow lg:grid-cols-[minmax(0,1fr)_420px]">
        <section aria-label="Manual" className="bg-desk p-4 max-lg:order-last">
          {/* Stays in view beside the forms, which are longer than the screen. */}
          <div className="flex flex-col gap-2 lg:sticky lg:top-4">
            <PdfFrame src={file} title={`PDF: ${title}`} className="h-[calc(100vh-6rem)]" />
            <a href={file} target="_blank" className={`${outlineButtonClass} self-start`}>
              Open the PDF in a new tab
            </a>
          </div>
        </section>
        <div className="flex min-w-0 flex-col divide-y divide-line px-6 *:py-6">
          <div className="flex flex-col gap-1.5">
            <h2 className="heading text-3xl wrap-anywhere">{title}</h2>
            <p>{statuses[status]}</p>
            {document.file_name && <p className="wrap-anywhere">File: {document.file_name}</p>}
            {item && status === "published" && (
              <p>
                <Link href={`/items/${item.id}`} className={tapLinkClass}>
                  Open the item page
                </Link>
              </p>
            )}
            {status === "pending_review" && (
              <p>
                <Link href="/review" className={tapLinkClass}>
                  Review it first
                </Link>
              </p>
            )}
          </div>
          {!inactive && (
            <Section title="Details">
              <DetailsForm key={document.id} document={document} items={items} />
            </Section>
          )}
          {item && !inactive && status !== "pending_review" && (
            <Section title="Picture">
              <p>
                {manual.has_picture
                  ? "This item has a picture. You can take another one from this manual."
                  : "This item has no picture. You can take one from this manual."}
              </p>
              <PictureForm
                itemId={item.id}
                documentId={document.id}
                hasPicture={manual.has_picture}
              />
            </Section>
          )}
          {!inactive && status !== "pending_review" && (
            <Section title="Passages">
              <div role="status" className="flex flex-col gap-1.5">
                {manual.chunks > 0 && (
                  <p>
                    Search finds {manual.chunks} {manual.chunks === 1 ? "passage" : "passages"} of
                    this manual, with {manual.average_characters} characters on average.
                  </p>
                )}
                {preparing && (
                  <p className="font-semibold">
                    Being prepared.
                    {status === "published" && " Until it is done, search uses the old passages."}
                  </p>
                )}
                {!preparing && manual.problem && (
                  <p className="font-semibold wrap-anywhere">The last try failed: {manual.problem}</p>
                )}
              </div>
              {preparing && <Live />}
              <SplitForm
                key={document.id}
                documentId={document.id}
                chunking={manual.chunking}
                preparing={preparing}
              />
            </Section>
          )}
          {status !== "pending_review" && (
            <Section title="Delete">
              <p>
                This deletes the PDF, its text, and any specs and picture taken from it. Answers
                that quote it are no longer shown, and the upload disappears from the list of the
                person who sent it. The item stays.
              </p>
              {!inactive && (
                <p>
                  To take it offline with a reason that person can read, withdraw it under Approved
                  instead.
                </p>
              )}
              <DeleteForm documentId={document.id} title={title} />
            </Section>
          )}
        </div>
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-lg font-bold">{title}</h3>
      {children}
    </section>
  );
}
