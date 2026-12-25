import type { Metadata } from "next";
import { Suspense } from "react";
import { signUpIsOpen } from "@/lib/invite-plugin";
import { listInvites } from "@/lib/invites";
import { requireAdmin } from "@/lib/session";
import { ReviewBar } from "../review-bar";
import { removeInvite } from "./actions";
import { InviteForm } from "./invite-form";

export const metadata: Metadata = { title: "Invite people | Synth KB" };

export default function PeoplePage() {
  return (
    <main className="flex grow flex-col">
      <Suspense fallback={<p className="px-6 py-8">Loading…</p>}>
        <People />
      </Suspense>
    </main>
  );
}

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

async function People() {
  const user = await requireAdmin("/review/people");
  const invites = await listInvites();
  const now = new Date();
  return (
    <>
      <ReviewBar user={user} current="people" />
      <div className="mx-auto grid w-full max-w-[1400px] gap-10 px-6 py-8 lg:grid-cols-[360px_minmax(0,1fr)]">
        <section aria-labelledby="invite" className="flex flex-col gap-4">
          <h2 id="invite" className="heading text-2xl">
            Invite someone
          </h2>
          <p>
            {signUpIsOpen()
              ? "Anyone can create an account now. An invitation saves them confirming their address."
              : "Only people with an invitation can create an account."}{" "}
            Inviting the same address again sends a new link.
          </p>
          <InviteForm />
        </section>
        <section aria-labelledby="waiting">
          <h2 id="waiting" className="heading border-b-2 pb-3 text-2xl">
            Not used yet
          </h2>
          {invites.length === 0 && <p className="py-4">No invitations are waiting.</p>}
          <ul>
            {invites.map(({ id, email, createdAt, expiresAt }) => (
              <li
                key={id}
                className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 border-b border-line py-3"
              >
                <div className="min-w-0">
                  <h3 className="text-lg font-bold wrap-anywhere">{email}</h3>
                  <p className="text-muted">
                    Sent {day.format(createdAt)},{" "}
                    {expiresAt > now ? `works until ${day.format(expiresAt)}` : "expired"}
                  </p>
                </div>
                <form action={removeInvite}>
                  <input type="hidden" name="id" value={id} />
                  <button
                    type="submit"
                    aria-label={`Cancel the invitation for ${email}`}
                    className="min-h-11 font-semibold text-action underline underline-offset-4 hover:text-action-dark"
                  >
                    Cancel
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
