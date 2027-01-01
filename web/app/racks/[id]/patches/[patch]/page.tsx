import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { linkClass } from "@/components/styles";
import { errorCode, tryAiFetch } from "@/lib/ai-service";
import { sourcePage } from "@/lib/catalog";
import { type Jack, jacksOf, moduleName, type Patch, type Suggestion } from "@/lib/racks";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Patch ideas | Synth KB" };

const area = "mx-auto w-full max-w-[1400px] px-6";

type Props = PageProps<"/racks/[id]/patches/[patch]">;

export default function Page({ params }: Props) {
  return (
    <main className="flex grow flex-col">
      <Suspense fallback={<div className="min-h-dvh bg-panel" />}>
        <SuggestionView params={params} />
      </Suspense>
    </main>
  );
}

const unavailable = {
  not_found: {
    title: "The manuals don't say enough",
    text: "The manuals of these modules don't name enough jacks for a patch that we can back up. Try a rack with other modules, or describe something else.",
  },
  withdrawn: {
    title: "These ideas are no longer available",
    text: "They quoted a manual that has since been withdrawn. Ask again to use the manuals we have now.",
  },
  pending: {
    title: "Still working on it",
    text: "Reload this page in a moment. If nothing appears, ask again.",
  },
  failed: { title: "This didn't work", text: "Go back to the rack and ask again." },
};

async function SuggestionView({ params }: Pick<Props, "params">) {
  const { id, patch } = await params;
  if (![id, patch].every((part) => /^\d{1,15}$/.test(part))) notFound();
  const user = await requireUser(`/racks/${id}/patches/${patch}`);
  const response = await tryAiFetch(user, `/patches/${patch}`);
  if (response?.status === 404 && (await errorCode(response)) === "patches_not_found") notFound();
  const found: Suggestion | null = response?.ok ? await response.json() : null;
  if (!found) {
    return (
      <p role="alert" className={`${area} py-10`}>
        This is unavailable right now. Try again in a moment.
      </p>
    );
  }
  if (String(found.rack_id) !== id) notFound();
  const other = found.status === "ready" ? undefined : unavailable[found.status];
  return (
    <>
      <div className="bg-panel">
        <div className={`${area} py-6`}>
          <Link
            href={`/racks/${id}`}
            className="font-semibold underline underline-offset-4 wrap-anywhere pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
          >
            Back to {found.rack_name}
          </Link>
          <h1 className="heading mt-2 text-4xl sm:text-5xl">{other?.title ?? "Patch ideas"}</h1>
          <p className="mt-3 max-w-[65ch] text-lg wrap-anywhere">
            {other?.text ?? (found.goal ? `For “${found.goal}”` : "For the modules in this rack")}
          </p>
        </div>
      </div>
      {!other && (
        <div className={`${area} py-9`}>
          <p className="max-w-[75ch]">
            <strong>These are ideas from an AI model, and nobody has tried them.</strong> We checked
            that the manuals name every jack and control. The routing, the settings and the sound
            are suggestions, so check the pages before you patch.
          </p>
          {found.patches.map((each, index) => (
            <PatchView key={index} patch={each} manuals={found.manuals} />
          ))}
          {found.left_out.length > 0 && (
            <p className="mt-10 text-muted">
              Not read for these ideas: {found.left_out.join(", ")}. Name a module when you ask, and
              it is read first.
            </p>
          )}
        </div>
      )}
    </>
  );
}

function JackName({ jack }: { jack: Jack }) {
  return (
    <span className="block min-w-0 wrap-anywhere">
      <span className="block text-label text-muted">{moduleName(jack)}</span>
      <strong className="text-lg">{jack.name}</strong>
    </span>
  );
}

function PatchView({ patch, manuals }: { patch: Patch; manuals: Suggestion["manuals"] }) {
  const { title, idea, cables, settings, listen, sound } = patch;
  return (
    <article className="mt-10 border-t-2 pt-6">
      <h2 className="heading text-3xl wrap-anywhere">{title}</h2>
      <p className="mt-3 max-w-[65ch] text-lg">{idea}</p>
      <div className="mt-6 grid items-start gap-x-16 gap-y-8 lg:grid-cols-[3fr_2fr]">
        <section>
          <h3 className="font-bold">Cables</h3>
          <ol className="mt-2 border-t border-line">
            {cables.map(({ output, input, why, shared }, index) => (
              <li key={index} className="border-b border-line py-3.5">
                <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-4">
                  <JackName jack={output} />
                  <span className="text-2xl font-bold text-action">
                    <span aria-hidden="true">→</span>
                    <span className="sr-only">into</span>
                  </span>
                  <JackName jack={input} />
                </div>
                <p className="mt-1.5">
                  {why}
                  {shared && (
                    <span className="block text-label text-muted">
                      This output feeds several inputs, so you need a multiple or stacking cables.
                    </span>
                  )}
                </p>
              </li>
            ))}
          </ol>
        </section>
        <div className="space-y-7">
          {settings.length > 0 && (
            <section>
              <h3 className="font-bold">Start with</h3>
              <ul className="mt-2 border-t border-line">
                {settings.map(({ control, position }, index) => (
                  <li key={index} className="border-b border-line py-2.5 wrap-anywhere">
                    <span className="block text-label text-muted">{moduleName(control)}</span>
                    <strong>{control.name}</strong>: {position}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h3 className="font-bold">Listen to</h3>
            <div className="mt-2">
              <JackName jack={listen} />
            </div>
            <p className="mt-2">{sound}</p>
          </section>
        </div>
      </div>
      <details className="mt-5">
        <summary className="min-h-11 cursor-pointer content-center font-semibold">
          Where the manuals name these
        </summary>
        <ul className="mt-2 grid gap-x-16 lg:grid-cols-2">
          {jacksOf(patch).map((jack, index) => {
            const manual = manuals.find(({ id }) => id === jack.document_id);
            const href = sourcePage(manual?.source_url, jack.page);
            return (
              <li key={index} className="border-t border-line py-3 wrap-anywhere">
                <strong>{jack.name}</strong>, {jack.item}
                <blockquote className="mt-1">“{jack.quote}”</blockquote>
                {href ? (
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className={`${linkClass} pointer-coarse:inline-block pointer-coarse:py-2.5`}
                  >
                    Page {jack.page}
                  </a>
                ) : (
                  <span className="text-muted">Page {jack.page}</span>
                )}
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-label text-muted">
          Pages are counted from the start of the PDF.
        </p>
      </details>
    </article>
  );
}
