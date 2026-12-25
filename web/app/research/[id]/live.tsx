"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const EVERY = 2_000;

/** Looks for the next step for as long as this is on the page. */
export function Live() {
  const router = useRouter();
  useEffect(() => {
    const look = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, EVERY);
    return () => clearInterval(look);
  }, [router]);
  return null;
}
