import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";

export const metadata: Metadata = { title: "Sign in | Synth KB" };

export default function Page({ searchParams }: PageProps<"/sign-in">) {
  return (
    <AuthForm mode="sign-in">
      <Suspense>
        <Notice searchParams={searchParams} />
      </Suspense>
    </AuthForm>
  );
}

/** What the link in an email did. A failed one keeps `confirmed` and adds `error`. */
async function Notice({ searchParams }: Pick<PageProps<"/sign-in">, "searchParams">) {
  const { error, confirmed, reset } = await searchParams;
  if (error) {
    return <p role="status">That link has expired. Sign in and we will send you a new one.</p>;
  }
  if (confirmed) return <p role="status">Your email address is confirmed. You can sign in now.</p>;
  if (reset) return <p role="status">Your new password is saved. Sign in with it.</p>;
  return null;
}
