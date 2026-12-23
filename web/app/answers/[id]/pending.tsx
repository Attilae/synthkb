"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const EVERY = 3_000;
const GIVE_UP = 60_000;

/** Looks for the answer until the question is a minute old. */
export function Pending({ age }: { age: number }) {
  const router = useRouter();
  // Each look brings a new age, but the wait is measured from the first.
  const [left] = useState(() => GIVE_UP - age);
  const [waiting, setWaiting] = useState(left > 0);

  useEffect(() => {
    if (!waiting) return;
    const look = setInterval(() => router.refresh(), EVERY);
    const stop = setTimeout(() => setWaiting(false), left);
    return () => {
      clearInterval(look);
      clearTimeout(stop);
    };
  }, [waiting, left, router]);

  return (
    <div role="status" className="mt-6 max-w-[60ch] text-lg">
      {waiting
        ? "This takes a few seconds. The answer appears here by itself."
        : "This is taking longer than it should. Ask your question again."}
    </div>
  );
}
