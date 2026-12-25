import type { Metadata } from "next";
import { Suspense } from "react";
import { aiGet } from "@/lib/ai-service";
import { requireUser } from "@/lib/session";
import { type Item, type Upload, uploadStatus, uploadTitle } from "@/lib/uploads";
import { UploadForm } from "./upload-form";

export const metadata: Metadata = { title: "Upload a manual | Synth KB" };

export default function UploadPage() {
  return (
    <main>
      <div className="bg-panel">
        <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-2.5 px-6 py-8">
          <h1 className="heading text-4xl sm:text-5xl">Upload a manual</h1>
          <p className="max-w-[60ch] text-lg">
            An admin checks every file before it can be searched. The PDF stays private; answers
            show only short quotes, and the item page can show a picture of the product from it.
          </p>
        </div>
      </div>
      <div className="mx-auto grid w-full max-w-[1400px] items-start gap-x-16 gap-y-11 px-6 py-9 lg:grid-cols-2">
        <Suspense fallback={<p>Loading…</p>}>
          <Uploads />
        </Suspense>
      </div>
    </main>
  );
}

const tones = {
  waiting: "bg-panel",
  working: "bg-action-pale text-action-dark",
  done: "bg-foreground text-background",
  refused: "bg-danger-pale text-danger-dark",
};

async function Uploads() {
  const user = await requireUser("/upload");
  const [items, uploads] = await Promise.all([
    aiGet<Item[]>(user, "/items"),
    aiGet<Upload[]>(user, "/uploads"),
  ]);
  if (!items || !uploads) {
    return <p role="alert">Uploading is unavailable right now. Try again in a moment.</p>;
  }
  return (
    <>
      <UploadForm items={items} />
      <section aria-labelledby="own-uploads">
        <h2 id="own-uploads" className="heading border-b-2 pb-3 text-2xl">
          Your uploads
        </h2>
        {uploads.length === 0 && <p className="py-4">Nothing yet. What you send appears here.</p>}
        <ul>
          {uploads.map((upload) => {
            const { label, note, tone } = uploadStatus(upload);
            return (
              <li key={upload.id} className="flex flex-col gap-1.5 border-b border-line py-4">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                  <h3 className="min-w-0 text-lg font-bold wrap-anywhere">
                    {uploadTitle(upload.document)}
                  </h3>
                  <span className={`rounded px-2.5 py-0.5 text-sm font-semibold ${tones[tone]}`}>
                    {label}
                  </span>
                </div>
                <p className="text-muted wrap-anywhere">{note}</p>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
