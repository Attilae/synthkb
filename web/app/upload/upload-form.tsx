"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { buttonClass, errorClass, fieldClass, inputClass } from "@/components/styles";
import {
  type Item,
  itemTitle,
  languages,
  type ManualDetails,
  MAX_UPLOAD_BYTES,
  uploadError,
} from "@/lib/uploads";

const details = ["item_id", "revision", "language", "source_url", "rights_note"] as const;
type Detail = (typeof details)[number];
const isDetail = (name: string): name is Detail => (details as readonly string[]).includes(name);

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

  const [filling, setFilling] = useState("");
  const reading = useRef<AbortController>(null);
  // What the PDF put in each field, to tell it from what the person typed.
  const filled = useRef<Partial<Record<Detail, string>>>({});

  /** Fill in the fields that nobody has changed. Without details, empty them again. */
  function fill(found?: ManualDetails) {
    const form = input.current?.form;
    for (const name of details) {
      const field = form?.elements.namedItem(name);
      if (
        !(
          field instanceof HTMLInputElement ||
          field instanceof HTMLSelectElement ||
          field instanceof HTMLTextAreaElement
        )
      ) {
        continue;
      }
      const empty = name === "language" ? "en" : "";
      if (field.value !== (filled.current[name] ?? empty)) continue;
      field.value = String(found?.[name] ?? empty);
      // An item that was added after this page loaded is not in the list.
      if (field instanceof HTMLSelectElement && field.selectedIndex < 0) field.value = empty;
      filled.current[name] = field.value;
    }
  }

  function stopReading() {
    reading.current?.abort();
    reading.current = null;
    setFilling("");
  }

  async function read(file: File) {
    const controller = new AbortController();
    reading.current = controller;
    setFilling("Reading the PDF to fill in the form…");
    const query = new URLSearchParams({ file_name: file.name.slice(-255) });
    const response = await fetch(`/api/uploads/details?${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/pdf" },
      body: file,
      signal: controller.signal,
    }).catch(() => null);
    const body = await response?.json().catch(() => null);
    // Another file was chosen, or this one was sent.
    if (reading.current !== controller) return;
    if (!response?.ok || !body) {
      const known = ["duplicate_file", "not_a_pdf", "signed_out"].includes(body?.error);
      setFilling(known ? "" : "We couldn't read the details from this PDF. Fill them in yourself.");
      if (known) setState({ error: uploadError(body.error) });
      return;
    }
    const found: ManualDetails = body;
    fill(found);
    const { maker, name, item_id } = found;
    const isNew = maker && name && !items.some(({ id }) => id === item_id);
    setFilling(
      Object.values(found).every((value) => value === null)
        ? "This PDF doesn't state its details. Fill them in yourself."
        : `Filled in from the PDF. Check it before you send it.${
            isNew ? ` It looks like the ${itemTitle({ maker, name })}, which isn't in the list yet.` : ""
          }`,
    );
  }

  function show() {
    const chosen = input.current?.files?.[0];
    const error = chosen && problemWith(chosen);
    if (error && input.current) input.current.value = "";
    setFile(error ? undefined : chosen);
    setState({ error });
    stopReading();
    fill();
    if (chosen && !error) void read(chosen);
  }

  // A file can be chosen before this script loads, which fires no change event here.
  useEffect(() => {
    if (input.current?.files?.length) show();
    return () => reading.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, after loading
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = input.current?.files?.[0];
    const error = problemWith(file);
    if (!file || error) return setState({ error });

    const query = new URLSearchParams({ file_name: file.name.slice(-255) });
    for (const [name, value] of new FormData(form)) {
      if (isDetail(name) && typeof value === "string" && value.trim()) {
        query.set(name, value.trim());
      }
    }
    stopReading();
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
    filled.current = {};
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
      <p role="status" className="empty:hidden">
        {filling}
      </p>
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
