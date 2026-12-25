"use client";

import { useActionState, useState } from "react";
import { PicturePicker } from "@/components/picture-picker";
import { errorClass, outlineButtonClass } from "@/components/styles";
import { savePicture } from "./actions";

export function PictureForm({
  itemId,
  documentId,
  hasPicture,
}: {
  itemId: number;
  documentId: number;
  hasPicture: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(
    async (previous: { error?: string }, form: FormData) => {
      const result = await savePicture(previous, form);
      if (!result.error) setOpen(false);
      return result;
    },
    {},
  );
  // The PDF is only read when someone wants to choose.
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={outlineButtonClass}>
        {hasPicture ? "Change the picture" : "Choose a picture"}
      </button>
    );
  }
  return (
    <form action={action} className="flex w-full max-w-md flex-col gap-3">
      <input type="hidden" name="item_id" value={itemId} />
      <input type="hidden" name="document_id" value={documentId} />
      <PicturePicker documentId={documentId} none="No picture" required />
      {state.error && !pending && (
        <p role="alert" className={errorClass}>
          {state.error}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={pending} className={outlineButtonClass}>
          {pending ? "Saving…" : "Save picture"}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="min-h-11 px-3 font-semibold text-action underline underline-offset-4"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
