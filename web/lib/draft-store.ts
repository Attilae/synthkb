"use client";

import { useMemo, useSyncExternalStore } from "react";

// What someone changed in a form but did not save. It lasts as long as the tab, also
// when they open another page or reload. In memory too, for when storage is blocked.

const memory = new Map<string, string | null>();
const listeners = new Set<() => void>();
const PREFIX = "draft:";

function read(name: string): string | null {
  if (!memory.has(name)) {
    let kept = null;
    try {
      kept = sessionStorage.getItem(PREFIX + name);
    } catch {
      // Blocked.
    }
    memory.set(name, kept);
  }
  return memory.get(name)!;
}

export function writeDraft(name: string, text: string | null): void {
  memory.set(name, text);
  try {
    if (text === null) sessionStorage.removeItem(PREFIX + name);
    else sessionStorage.setItem(PREFIX + name, text);
  } catch {
    // Blocked or full.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The draft in this text, unless it was made from other values than these. */
export function parseDraft<T>(text: string | null, base: string): T | undefined {
  if (!text) return undefined;
  try {
    const kept = JSON.parse(text);
    return kept.base === base ? kept.draft : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The unsaved draft with this name, and a function to replace it. `base` says what the
 * draft was made from: once that changes, for example because it was saved, the old draft
 * no longer counts.
 */
export function useDraft<T>(name: string, base: string) {
  const text = useSyncExternalStore(
    subscribe,
    () => read(name),
    () => null,
  );
  const draft = useMemo(() => parseDraft<T>(text, base), [text, base]);
  const setDraft = (next: T | undefined) =>
    writeDraft(name, next === undefined ? null : JSON.stringify({ base, draft: next }));
  return [draft, setDraft] as const;
}
