import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AuthForm, AuthPage } from "@/components/auth-form";
import { tapLinkClass } from "@/components/styles";
import { signUpIsOpen } from "@/lib/invite-plugin";
import { invitedEmail } from "@/lib/invites";
import { turnstileKeys } from "@/lib/turnstile";

export const metadata: Metadata = {
  title: "Create account | Synth KB",
  // The address can hold the token of an invitation.
  referrer: "no-referrer",
};

export default function Page({ searchParams }: PageProps<"/sign-up">) {
  return (
    <Suspense>
      <SignUp searchParams={searchParams} />
    </Suspense>
  );
}

async function SignUp({ searchParams }: Pick<PageProps<"/sign-up">, "searchParams">) {
  const { invite: token } = await searchParams;
  if (typeof token === "string" && token) {
    const email = await invitedEmail(token);
    if (email) return <AuthForm mode="sign-up" invite={{ token, email }} />;
    return (
      <AuthPage title="This invitation does not work">
        <p>It has expired or was already used. If you have an account, sign in.</p>
        <SignIn />
      </AuthPage>
    );
  }
  if (signUpIsOpen()) {
    return <AuthForm mode="sign-up" siteKey={turnstileKeys()?.siteKey} />;
  }
  return (
    <AuthPage title="Synth KB is invite-only">
      <p>
        We are trying it out with a small group. With an invitation, open the link in that email to
        create your account. Browsing is open to everyone.
      </p>
      <SignIn />
    </AuthPage>
  );
}

function SignIn() {
  return (
    <Link href="/sign-in" className={tapLinkClass}>
      Sign in
    </Link>
  );
}
