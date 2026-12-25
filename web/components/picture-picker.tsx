"use client";

import { useEffect, useState } from "react";
import type { PictureSuggestion } from "@/lib/uploads";

/**
 * Pictures found in a manual, as radio buttons named "picture". None of them is chosen
 * at first, because what is chosen becomes public. With `required`, `none` is not chosen
 * either, for where it would take a picture away.
 */
export function PicturePicker({
  documentId,
  none,
  required = false,
}: {
  documentId: number;
  none: string;
  required?: boolean;
}) {
  const [found, setFound] = useState<PictureSuggestion[] | "reading" | "failed">("reading");
  // Kept here: React resets a form's own values after its action, even a refused one.
  const [chosen, setChosen] = useState(required ? null : "");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/documents/${documentId}/pictures`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : "failed"))
      .catch(() => "failed")
      .then((result) => !controller.signal.aborted && setFound(result));
    return () => controller.abort();
  }, [documentId]);

  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="pb-1 text-lg font-bold">Picture</legend>
      <p role="status" className="text-label text-muted">
        {found === "reading"
          ? "Looking for pictures in the PDF…"
          : found === "failed"
            ? "The pictures could not be read. You can add one later on the item page."
            : found.length === 0
              ? "No pictures were found in the PDF."
              : "Found in the PDF. The one you choose is shown to everyone."}
      </p>
      {Array.isArray(found) && (found.length > 0 || required) && (
        <div className="grid grid-cols-3 gap-2">
          {[null, ...found].map((suggestion, index) => {
            const value = suggestion ? JSON.stringify(suggestion.cutout) : "";
            return (
              <label
                key={value}
                className="relative flex aspect-square cursor-pointer items-center justify-center rounded-md border-[1.5px] border-control bg-background p-1.5 text-center text-label has-checked:border-action has-checked:bg-action-pale has-checked:ring-2 has-checked:ring-action has-focus-visible:outline-3 has-focus-visible:outline-offset-3 has-focus-visible:outline-action"
              >
                <input
                  type="radio"
                  name="picture"
                  value={value}
                  required={required}
                  checked={chosen === value}
                  onChange={() => setChosen(value)}
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                />
                {suggestion ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`data:image/webp;base64,${suggestion.preview}`}
                    alt={`Picture ${index}, from page ${suggestion.cutout.page}`}
                    className="size-full object-contain"
                  />
                ) : (
                  none
                )}
              </label>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}
