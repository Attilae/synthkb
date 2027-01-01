import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { Suspense } from "react";
import { fieldClass, inputClass, outlineButtonClass, tapLinkClass } from "@/components/styles";
import { signUpIsOpen } from "@/lib/invite-plugin";
import { listInvites } from "@/lib/invites";
import { requireAdmin } from "@/lib/session";
import { type Account, ACCOUNTS_PER_PAGE, listAccounts } from "@/lib/users";
import { ReviewBar } from "../review-bar";
import { AccountActions } from "./account-actions";
import { removeInvite } from "./actions";
import { InviteForm } from "./invite-form";

export const metadata: Metadata = { title: "Manage people | Synth KB" };

export default function PeoplePage({ searchParams }: PageProps<"/review/people">) {
  return (
    <main className="flex grow flex-col">
      <Suspense fallback={<p className="px-6 py-8">Loading…</p>}>
        <People searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

async function People({ searchParams }: Pick<PageProps<"/review/people">, "searchParams">) {
  const user = await requireAdmin("/review/people");
  const params = await searchParams;
  const search = typeof params.q === "string" ? params.q.trim().slice(0, 254) : "";
  const page = /^[1-9]\d{0,5}$/.test(String(params.page)) ? Number(params.page) : 1;
  const [invites, { accounts, total }] = await Promise.all([
    listInvites(),
    listAccounts(search, page),
  ]);
  const now = new Date();
  return (
    <>
      <ReviewBar user={user} current="people" />
      <div className="mx-auto grid w-full max-w-[1400px] gap-10 px-6 py-8 lg:grid-cols-[360px_minmax(0,1fr)]">
        <div className="flex flex-col gap-10">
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
        <Accounts {...{ accounts, total, search, page }} you={user.id} />
      </div>
    </>
  );
}

function Accounts({
  accounts,
  total,
  search,
  page,
  you,
}: {
  accounts: Account[];
  total: number;
  search: string;
  page: number;
  you: string;
}) {
  const link = (to: number) =>
    `/review/people?${new URLSearchParams({ ...(search && { q: search }), page: String(to) })}`;
  return (
    <section aria-labelledby="accounts" className="min-w-0">
      <h2 id="accounts" className="heading border-b-2 pb-3 text-2xl">
        Accounts ({total})
      </h2>
      <Form action="/review/people" className="flex flex-wrap items-end gap-3 border-b border-line py-4">
        <label className={`${fieldClass} grow basis-56`}>
          Name or email
          <input
            key={search}
            name="q"
            type="search"
            maxLength={254}
            defaultValue={search}
            className={inputClass}
          />
        </label>
        <button type="submit" className={outlineButtonClass}>
          Search
        </button>
      </Form>
      {search && (
        <p className="pt-4">
          <Link href="/review/people" className={tapLinkClass}>
            Show all accounts
          </Link>
        </p>
      )}
      {accounts.length === 0 && <p className="py-4">No accounts found.</p>}
      <ul>
        {accounts.map((account) => (
          <li key={account.id} className="flex flex-col gap-1 border-b border-line py-4">
            <h3 className="text-lg font-bold wrap-anywhere">{account.name}</h3>
            <p className="wrap-anywhere">{account.email}</p>
            <p className="text-muted">
              {[
                account.role === "admin" ? "Admin" : "User",
                `joined ${day.format(account.createdAt)}`,
                !account.emailVerified && "address not confirmed",
                account.assistants && "can connect assistants",
              ]
                .filter(Boolean)
                .join(", ")}
            </p>
            {account.blocked && (
              <p className="font-semibold text-danger wrap-anywhere">
                Blocked{account.blockReason && `: ${account.blockReason}`}
              </p>
            )}
            {account.id === you && <p className="text-muted">This is you.</p>}
            <AccountActions
              id={account.id}
              name={account.name}
              isYou={account.id === you}
              isAdmin={account.role === "admin"}
              blocked={account.blocked}
              assistants={account.assistants}
            />
          </li>
        ))}
      </ul>
      {total > ACCOUNTS_PER_PAGE && (
        <nav aria-label="Pages of accounts" className="flex gap-6 py-6">
          {page > 1 && (
            <Link href={link(page - 1)} className={tapLinkClass}>
              Newer accounts
            </Link>
          )}
          {page * ACCOUNTS_PER_PAGE < total && (
            <Link href={link(page + 1)} className={tapLinkClass}>
              Older accounts
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}
