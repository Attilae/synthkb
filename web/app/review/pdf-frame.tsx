"use client";

import { useSyncExternalStore } from "react";

// The `lg` breakpoint, where the review pages get their columns.
const wide = "(min-width: 64rem)";

function subscribe(listener: () => void) {
  const query = matchMedia(wide);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

/**
 * The PDF beside a review form, only on wide screens. Browsers load a frame that CSS
 * hides, even a lazy one, so phones must not get the frame at all.
 */
export function PdfFrame({ src, title, className }: Record<"src" | "title" | "className", string>) {
  const isWide = useSyncExternalStore(
    subscribe,
    () => matchMedia(wide).matches,
    () => false,
  );
  const box = `min-h-96 w-full bg-background max-lg:hidden ${className}`;
  // The empty box keeps the place until React knows the width.
  return isWide ? <iframe src={src} title={title} className={box} /> : <div className={box} />;
}
