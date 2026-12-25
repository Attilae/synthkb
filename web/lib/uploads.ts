// The shapes ai/src/synthkb/documents.py returns, and how they read on a page.

import type { ModuleFunction } from "./functions";

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export const itemKinds = { module: "Module", synth: "Synth", other: "Other" } as const;

export type Item = { id: number; maker: string; name: string; kind: keyof typeof itemKinds };

export type DocumentStatus =
  | "pending_review"
  | "approved"
  | "processing"
  | "published"
  | "rejected"
  | "failed"
  | "withdrawn";

export type UploadedDocument = {
  id: number;
  status: DocumentStatus;
  file_name: string | null;
  revision: string | null;
  language: string;
  source_url: string | null;
  rights_note: string | null;
  item: Item | null;
};

export type Upload = {
  id: number;
  created_at: string;
  reason: string | null;
  document: UploadedDocument;
};

export type SubmissionStatus = "pending_review" | "approved" | "rejected";

export type Submission = Upload & { submitted_by: string; status: SubmissionStatus };

export const languages = {
  en: "English",
  de: "German",
  fr: "French",
  it: "Italian",
  es: "Spanish",
  ja: "Japanese",
} as const;

/** What a model read from a PDF, as ai/src/synthkb/details.py returns it. Unchecked. */
export type ManualDetails = {
  maker: string | null;
  name: string | null;
  kind: Item["kind"] | null;
  /** The main one first, and only for modules. */
  functions: ModuleFunction[] | null;
  revision: string | null;
  language: keyof typeof languages | null;
  source_url: string | null;
  rights_note: string | null;
  /** The item with this maker and name, if we have it. */
  item_id: number | null;
};

/** A part of a page, as ai/src/synthkb/pictures.py describes it. */
export type Cutout = Record<"page" | "left" | "top" | "right" | "bottom", number>;
export type PictureSuggestion = { cutout: Cutout; preview: string };

/** The choice made in PicturePicker. It comes from the browser, but the AI service checks it. */
export function cutoutIn(form: FormData): Cutout | null {
  const value = form.get("picture");
  return typeof value === "string" && value ? JSON.parse(value) : null;
}

export const itemTitle = (item: Pick<Item, "maker" | "name">) => `${item.maker} ${item.name}`;

export function uploadTitle({ id, item, file_name }: UploadedDocument): string {
  return item ? itemTitle(item) : (file_name ?? `Upload ${id}`);
}

export function languageName(code: string): string {
  return code in languages ? languages[code as keyof typeof languages] : code;
}

/** What the uploader sees. `failed` is for an admin to fix, so it reads as unfinished. */
export function uploadStatus({ reason, document }: Upload): {
  label: string;
  note: string;
  tone: "waiting" | "working" | "done" | "refused";
} {
  switch (document.status) {
    case "pending_review":
      return { label: "Waiting for review", note: "An admin will check it.", tone: "waiting" };
    case "approved":
    case "processing":
      return {
        label: "Being prepared",
        note: "Approved. It can be searched in a few minutes.",
        tone: "working",
      };
    case "failed":
      return {
        label: "Delayed",
        note: "Approved, but we could not read it yet. An admin can try again.",
        tone: "working",
      };
    case "published":
      return { label: "Published", note: "It can be searched now.", tone: "done" };
    case "rejected":
      return { label: "Rejected", note: `Reason: ${reason}`, tone: "refused" };
    case "withdrawn":
      return {
        label: "Withdrawn",
        note: reason ? `Reason: ${reason}` : "It can no longer be searched.",
        tone: "refused",
      };
  }
}

/** Why an upload was refused, from the error code the AI service sent. */
export function uploadError(code: string): string {
  switch (code) {
    case "not_a_pdf":
      return "That isn't a PDF. Choose a PDF file.";
    case "file_too_large":
      return "That file is over 50 MB. Choose a smaller one.";
    case "duplicate_file":
      return "We already have this exact file, so there is no need to send it again.";
    case "item_not_found":
      return "That item no longer exists. Choose another one.";
    case "signed_out":
      return "You are signed out. Sign in and try again.";
    case "status_422":
      return "Check the details: links must start with http:// or https://.";
    default:
      return "The upload didn't work. Try again in a moment.";
  }
}
