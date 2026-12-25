import { nextPath } from "./next-path";

// Where someone was, and what they were about to ask, while they sign in or create an
// account. Kept in the browser: confirming an address happens in another tab, and
// nothing a visitor typed may end up in a link or an email.

const KEY = "return-to";
const DAY = 24 * 60 * 60 * 1000;

export type ReturnTo = { path: string; question?: string };

export function remember(path: string, question?: string): void {
  if (!nextPath(path)) return;
  // The sign-in page only knows the path. It must not drop the question.
  const kept = question ?? (recall()?.path === path ? recall()?.question : undefined);
  try {
    localStorage.setItem(KEY, JSON.stringify({ path, question: kept, at: Date.now() }));
  } catch {
    // Storage can be full or blocked. Then people return to the home page.
  }
}

export function recall(): ReturnTo | undefined {
  try {
    const { path, question, at } = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!nextPath(path) || !(Date.now() - at < DAY)) return undefined;
    return { path, question: typeof question === "string" ? question : undefined };
  } catch {
    return undefined;
  }
}

/** Where to go after signing in. A question stays, for the form on that page. */
export function takePath(): string {
  const kept = recall();
  if (!kept?.question) forget();
  return kept?.path ?? "/";
}

export function forget(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // As above.
  }
}
