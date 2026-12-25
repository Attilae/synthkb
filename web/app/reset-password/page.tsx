import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AuthForm, AuthPage } from "@/components/auth-form";
import { tapLinkClass } from "@/components/styles";

export const metadata: Metadata = {
  title: "Choose a new password | Synth KB",
  // The address holds the token from the email.
  referrer: "no-referrer",
  robots: { index: false },
};

export default function Page({ searchParams }: PageProps<"/reset-password">) {
  return (
    <Suspense>
      <Reset searchParams={searchParams} />
    </Suspense>
  );
}

async function Reset({ searchParams }: Pick<PageProps<"/reset-password">, "searchParams">) {
  const { token } = await searchParams;
  if (typeof token === "string" && token) return <AuthForm mode="reset" token={token} />;
  return (
    <AuthPage title="This link does not work">
      <p>It has expired or was already used.</p>
      <Link href="/forgot-password" className={tapLinkClass}>
        Get a new link
      </Link>
    </AuthPage>
  );
}
