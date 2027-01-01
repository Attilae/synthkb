"use client";

import { type FormEvent, startTransition, useActionState, useState } from "react";
import {
  buttonClass,
  dangerButtonClass,
  errorClass,
  fieldClass,
  inputClass,
  outlineButtonClass,
} from "@/components/styles";
import { type Chunking, chunkLimits, maxOverlap } from "@/lib/manuals";
import { type Item, itemTitle, languages, type UploadedDocument } from "@/lib/uploads";
import { deleteManual, type ManualState, saveDetails, splitAgain } from "./actions";

/** An action whose form keeps what was typed. React empties a form after its action. */
function useKeptForm(send: (state: ManualState, form: FormData) => Promise<ManualState>) {
  const [state, action, pending] = useActionState(send, {});
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => action(form));
  }
  return { state: pending ? {} : state, pending, form: { action, onSubmit } };
}

function Problem({ children }: { children?: string }) {
  if (!children) return null;
  return (
    <p role="alert" className={errorClass}>
      {children}
    </p>
  );
}

export function DetailsForm({ document, items }: { document: UploadedDocument; items: Item[] }) {
  const { state, pending, form } = useKeptForm(saveDetails);
  const { language } = document;
  return (
    <form {...form} className="flex flex-col gap-4">
      <input type="hidden" name="document_id" value={document.id} />
      <label className={fieldClass}>
        Item
        <select name="item_id" defaultValue={document.item?.id ?? ""} className={inputClass}>
          {!document.item && <option value="">Not chosen yet</option>}
          {items.map((item) => (
            <option key={item.id} value={item.id}>
              {itemTitle(item)}
            </option>
          ))}
        </select>
        <span className="font-normal text-muted">
          If you choose another item, its specs have to be checked again.
        </span>
      </label>
      <div className="grid grid-cols-2 items-end gap-3.5">
        <label className={fieldClass}>
          Revision
          <input
            name="revision"
            maxLength={200}
            defaultValue={document.revision ?? ""}
            className={inputClass}
          />
        </label>
        <label className={fieldClass}>
          Language
          <select name="language" defaultValue={language} className={inputClass}>
            {!(language in languages) && <option value={language}>{language}</option>}
            {Object.entries(languages).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className={fieldClass}>
        Link to the source
        <input
          name="source_url"
          type="url"
          maxLength={2000}
          placeholder="https://"
          defaultValue={document.source_url ?? ""}
          className={inputClass}
        />
      </label>
      <label className={fieldClass}>
        Rights note
        <textarea
          name="rights_note"
          rows={2}
          maxLength={2000}
          defaultValue={document.rights_note ?? ""}
          className={inputClass}
        />
      </label>
      <Problem>{state.error}</Problem>
      <div className="flex items-center gap-4">
        <button type="submit" disabled={pending} className={buttonClass}>
          {pending ? "Saving…" : "Save details"}
        </button>
        <span role="status">{state.saved && "Saved."}</span>
      </div>
    </form>
  );
}

export function SplitForm({
  documentId,
  chunking,
  preparing,
}: {
  documentId: number;
  chunking: Chunking;
  preparing: boolean;
}) {
  const { state, pending, form } = useKeptForm(splitAgain);
  const { min, max, usual } = chunkLimits;
  return (
    <form {...form} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="document_id" value={documentId} />
      <div className="grid grid-cols-2 items-end gap-3.5">
        <label className={fieldClass}>
          Longest passage
          <input
            name="characters"
            type="number"
            min={min}
            max={max}
            defaultValue={chunking.characters}
            className={inputClass}
          />
        </label>
        <label className={fieldClass}>
          Overlap
          <input
            name="overlap"
            type="number"
            min={0}
            max={maxOverlap(max)}
            defaultValue={chunking.overlap}
            className={inputClass}
          />
        </label>
      </div>
      <p className="text-label text-muted">
        In characters. Usually {usual.characters} and {usual.overlap}. Short passages suit tables
        and lists of facts. Long ones keep explanations together, but make answers cost more. A
        passage never goes past the end of a page.
      </p>
      <Problem>{state.error}</Problem>
      <button
        type="submit"
        disabled={pending || preparing}
        className={`${outlineButtonClass} self-start`}
      >
        {pending ? "Starting…" : preparing ? "Being prepared…" : "Split again"}
      </button>
    </form>
  );
}

export function DeleteForm({ documentId, title }: { documentId: number; title: string }) {
  const [asking, setAsking] = useState(false);
  const { state, pending, form } = useKeptForm(deleteManual);
  if (!asking) {
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        className={`${outlineButtonClass} self-start`}
      >
        Delete this manual
      </button>
    );
  }
  return (
    <form {...form} className="flex flex-col gap-4">
      <input type="hidden" name="document_id" value={documentId} />
      <p role="alert" className="font-semibold wrap-anywhere">
        Delete the manual of {title} for good? This can&apos;t be undone.
      </p>
      <Problem>{state.error}</Problem>
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={pending} className={`${dangerButtonClass} grow`}>
          {pending ? "Deleting…" : "Delete for good"}
        </button>
        <button
          type="button"
          autoFocus
          onClick={() => setAsking(false)}
          className={`${outlineButtonClass} grow`}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
