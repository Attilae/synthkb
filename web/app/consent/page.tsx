import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { Suspense } from "react";
import { AuthPage } from "@/components/auth-form";
import { auth } from "@/lib/auth";
import { getCurrentUser } from "@/lib/session";
import { ConsentForm } from "./consent-form";

export const metadata: Metadata = { title: "Connect an assistant | Synth KB" };

export default function Page({ searchParams }: PageProps<"/consent">) {
  return (
    <AuthPage title="Connect an assistant">
      <Suspense>
        <Consent searchParams={searchParams} />
      </Suspense>
    </AuthPage>
  );
}

/** Better Auth sends people here with a signed query, which the form sends back. */
async function Consent({ searchParams }: Pick<PageProps<"/consent">, "searchParams">) {
  const query = new URLSearchParams(
    Object.entries(await searchParams).flatMap(([name, value]) =>
      [value ?? []].flat().map((one) => [name, one]),
    ),
  );
  const user = await getCurrentUser();
  const { secret } = await auth.$context;
  const expired = <p role="alert">This request has expired. Connect again from your assistant.</p>;
  if (!user || !(await verifyOAuthQueryParams(query.toString(), secret))) return expired;
  if (!user.assistants) {
    return (
      <p>
        We are still testing this with a few people, and{" "}
        <strong className="wrap-anywhere">{user.email}</strong> is not one of them yet. You can
        close this page.
      </p>
    );
  }
  const client = await auth.api
    .getOAuthClientPublic({
      query: { client_id: query.get("client_id") ?? "" },
      headers: await headers(),
    })
    .catch(() => null);
  if (!client) return expired;

  // The name is whatever the assistant calls itself. Where the answer goes cannot be faked.
  const target = new URL(query.get("redirect_uri") ?? "");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname);
  return (
    <>
      <p>
        An app that calls itself{" "}
        <strong className="wrap-anywhere">{client.client_name || "unnamed"}</strong> wants to use
        Synth KB as <strong className="wrap-anywhere">{user.email}</strong>.
      </p>
      <ul className="flex list-disc flex-col gap-2 pl-5">
        <li>It can search the manuals, read specs and check racks.</li>
        <li>It cannot change anything, or see your name, email address or questions.</li>
        <li>
          {local ? (
            "It runs on this computer."
          ) : (
            <>
              It gets access through{" "}
              <strong className="wrap-anywhere">{target.host || target.protocol}</strong>.
            </>
          )}
        </li>
      </ul>
      <p className="text-muted">Only allow this if you just started it yourself.</p>
      <ConsentForm />
    </>
  );
}
