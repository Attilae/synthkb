"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signInPath } from "@/lib/next-path";
import { type ManualRequest, requestTitle, voteCount } from "@/lib/requests";
import { vote } from "./actions";

const box =
  "flex min-h-14 w-20 shrink-0 flex-col items-center justify-center rounded-md border-2 border-foreground text-label leading-tight font-semibold";

export function VoteButton({ request, signedIn }: { request: ManualRequest; signedIn: boolean }) {
  const [error, action, pending] = useActionState(vote, "");
  // Show the new vote at once; the page brings the saved one.
  const voted = request.voted !== pending;
  const votes = request.votes + (pending ? (voted ? 1 : -1) : 0);
  const content = (
    <>
      <span className="text-xl font-bold">{votes}</span>
      {voted ? "Voted" : "Vote"}
    </>
  );
  const label = `Vote for ${requestTitle(request)}, ${voteCount(votes)}`;
  if (!signedIn) {
    return (
      <Link href={signInPath("/requests")} aria-label={`Sign in to vote for ${requestTitle(request)}, ${voteCount(votes)}`} className={box}>
        {content}
      </Link>
    );
  }
  return (
    <form action={action}>
      <input type="hidden" name="id" value={request.id} />
      <input type="hidden" name="voted" value={String(request.voted)} />
      <button
        type="submit"
        disabled={pending}
        aria-pressed={voted}
        aria-label={label}
        className={`${box} aria-pressed:bg-foreground aria-pressed:text-background`}
      >
        {content}
      </button>
      <p role="alert" className="mt-1 w-20 text-sm font-semibold text-danger empty:hidden">
        {!pending && error}
      </p>
    </form>
  );
}
