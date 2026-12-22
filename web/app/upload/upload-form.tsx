"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { buttonClass, errorClass, fieldClass, inputClass } from "@/components/styles";
import { type Item, itemTitle, languages, MAX_UPLOAD_BYTES, uploadError } from "@/lib/uploads";

const details = ["item_id", "revision", "language", "source_url", "rights_note"];

function problemWith(file: File | undefined): string | undefined {
  if (!file) return "Choose a PDF first.";
  if (!/\.pdf$/i.test(file.name)) return uploadError("not_a_pdf");
  if (file.size > MAX_UPLOAD_BYTES) return uploadError("file_too_large");
}

export function UploadForm({ items }: { items: Item[] }) {
  const router = useRouter();
  // The input holds the file; this only mirrors it to show its name.
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [state, setState] = useState<{ error?: string; sending?: boolean; sent?: boolean }>({});

  function show() {
    const chosen = input.current?.files?.[0];
    const error = chosen && problemWith(chosen);
    if (error && input.current) input.current.value = "";
    setFile(error ? undefined : chosen);
    setState({ error });
  }

  // A file can be chosen before this script loads, which fires no change event here.
  useEffect(() => {
    if (input.current?.files?.length) show();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = input.current?.files?.[0];
    const error = problemWith(file);
    if (!file || error) return setState({ error });

    const query = new URLSearchParams({ file_name: file.name.slice(-255) });
    for (const [name, value] of new FormData(form)) {
      if (details.includes(name) && typeof value === "string" && value.trim()) {
        query.set(name, value.trim());
      }
    }
    setState({ sending: true });
    const response = await fetch(`/api/uploads?${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/pdf" },
      body: file,
    }).catch(() => null);
    if (!response?.ok) {
      const body = await response?.json().catch(() => null);
      return setState({ error: uploadError(body?.error ?? "") });
    }
    form.reset();
    setFile(undefined);
    setState({ sent: true });
    router.refresh();
  }

  return (
    <form
      onSubmit={submit}
      onChange={() => state.sent && setState({})}
      className="flex flex-col gap-5"
    >
      <label
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (!input.current || state.sending) return;
          input.current.files = event.dataTransfer.files;
          show();
        }}
        className="relative flex min-h-42 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border-2 border-dashed p-5 text-center has-focus-visible:outline-3 has-focus-visible:outline-offset-3 has-focus-visible:outline-action"
      >
        <span className="text-xl font-bold wrap-anywhere">
          {file ? file.name : "Choose a PDF or drop it here"}
        </span>
        <span>{file ? "Choose another file" : "Up to 50 MB"}</span>
        <input
          ref={input}
          type="file"
          accept="application/pdf,.pdf"
          aria-label="PDF file"
          className="absolute inset-0 -z-10 opacity-0"
          onChange={show}
        />
      </label>
      {state.error && (
        <p role="alert" className={errorClass}>
          {state.error}
        </p>
      )}
      <label className={fieldClass}>
        What is it for?
        <select name="item_id" className={inputClass}>
          <option value="">It&apos;s not in the list</option>
          {items.map((item) => (
            <option key={item.id} value={item.id}>
              {itemTitle(item)}
            </option>
          ))}
        </select>
        <span className="font-normal text-muted">
          If it&apos;s not in the list, an admin adds it from the manual.
        </span>
      </label>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className={fieldClass}>
          Revision (optional)
          <input name="revision" maxLength={200} placeholder="v2, 2021" className={inputClass} />
        </label>
        <label className={fieldClass}>
          Language
          <select name="language" className={inputClass}>
            {Object.entries(languages).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className={fieldClass}>
        Where did you get it? (optional)
        <input
          name="source_url"
          type="url"
          maxLength={2000}
          placeholder="https://"
          className={inputClass}
        />
        <span className="font-normal text-muted">
          A link to the maker&apos;s page helps it get approved.
        </span>
      </label>
      <label className={fieldClass}>
        Rights note (optional)
        <textarea
          name="rights_note"
          rows={2}
          maxLength={2000}
          placeholder="For example: free download from the maker"
          className={inputClass}
        />
      </label>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <button type="submit" disabled={state.sending} className={buttonClass}>
          {state.sending ? "Sending…" : "Send for review"}
        </button>
        <p role="status" className="font-semibold">
          {state.sent && "Sent. It is now in your list."}
        </p>
      </div>
    </form>
  );
}
