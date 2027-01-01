"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { authClient } from "@/lib/auth-client";
import { nextPath } from "@/lib/next-path";
import { remember, takePath } from "@/lib/return-to";
import { HUMAN_HEADER, INVITE_HEADER } from "@/lib/sign-up-headers";
import { buttonClass, fieldClass, inputClass, tapLinkClass } from "./styles";
import { useHuman } from "./use-human";

type Mode = "sign-in" | "sign-up" | "forgot" | "reset";

const titles: Record<Mode, string> = {
  "sign-in": "Sign in",
  "sign-up": "Create account",
  forgot: "Forgot your password?",
  reset: "Choose a new password",
};

const buttons: Record<Mode, string> = {
  "sign-in": "Sign in",
  "sign-up": "Create account",
  forgot: "Send the link",
  reset: "Save password",
};

function problem(error: { status: number; code?: string; message?: string }): string {
  if (error.status === 429) return "Too many attempts. Wait a while and try again.";
  if (error.code === "EMAIL_NOT_VERIFIED") {
    return "Confirm your email address first. We just sent you a new link.";
  }
  if (error.code === "INVALID_TOKEN") return "This link has expired or was already used.";
  return error.message ?? "Something went wrong. Try again.";
}

export function AuthForm({
  mode,
  token,
  invite,
  siteKey,
  children,
}: {
  mode: Mode;
  /** From the link in the email, to choose a new password. */
  token?: string;
  /** From an invitation, which also proves the address. */
  invite?: { token: string; email: string };
  /** To check that a person signs up. */
  siteKey?: string;
  children?: ReactNode;
}) {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState<string>();
  const { box, prepare, check } = useHuman(siteKey, "sign-up");

  // Kept in the browser, because confirming an address opens a new tab.
  useEffect(() => {
    const next = nextPath(new URLSearchParams(window.location.search).get("next"));
    if (next) remember(next);
  }, []);

  const newPassword = mode === "sign-up" || mode === "reset";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    let humanToken: string | undefined;
    const send = {
      "sign-in": () => authClient.signIn.email({ email, password }),
      "sign-up": () =>
        authClient.signUp.email(
          { name: String(form.get("name")), email, password },
          {
            headers: {
              ...(invite && { [INVITE_HEADER]: invite.token }),
              ...(humanToken && { [HUMAN_HEADER]: humanToken }),
            },
          },
        ),
      forgot: () => authClient.requestPasswordReset({ email, redirectTo: "/reset-password" }),
      reset: () => authClient.resetPassword({ newPassword: password, token }),
    }[mode];
    setPending(true);
    setError(undefined);
    try {
      if (siteKey) {
        humanToken = await check();
        if (!humanToken) {
          setError("We could not check that you are not a bot. Try again.");
          return;
        }
      }
      let result = await send();
      if (invite && !result.error) result = await authClient.signIn.email({ email, password });
      if (result.error) {
        setError(problem(result.error));
      } else if ((mode === "sign-up" && !invite) || mode === "forgot") {
        setSentTo(email);
      } else if (result.data && "url" in result.data && result.data.url) {
        // An assistant sent this person here. The auth client is already leaving for
        // the consent page.
        return;
      } else {
        router.push(mode === "reset" ? "/sign-in?reset=1" : takePath());
        router.refresh();
      }
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setPending(false);
    }
  }

  if (sentTo) {
    return (
      <AuthPage title="Check your email">
        <div role="status" className="flex flex-col gap-4">
          {mode === "sign-up" ? (
            <p>
              We sent a link to <strong className="wrap-anywhere">{sentTo}</strong>. Open it to
              confirm your address, then sign in.
            </p>
          ) : (
            <p>
              If <strong className="wrap-anywhere">{sentTo}</strong> has an account, we sent it a
              link to choose a new password. It works for one hour.
            </p>
          )}
          <p className="text-muted">
            Nothing there? Check your spam folder.
            {mode === "sign-up" && " Signing in sends you a new link."}
          </p>
        </div>
        <Link href="/sign-in" className={tapLinkClass}>
          Go to sign in
        </Link>
      </AuthPage>
    );
  }

  return (
    <AuthPage title={titles[mode]}>
      {children}
      {/* POST, so a submit before the script loads never puts the password in the URL. */}
      <form method="post" onSubmit={submit} onFocus={prepare} className="flex flex-col gap-5">
        {mode === "sign-up" && (
          <label className={fieldClass}>
            Name
            <input name="name" required maxLength={100} autoComplete="name" className={inputClass} />
          </label>
        )}
        {mode !== "reset" && (
          <label className={fieldClass}>
            Email
            <input
              name="email"
              type="email"
              required
              autoComplete="email"
              readOnly={Boolean(invite)}
              defaultValue={invite?.email}
              className={`${inputClass} read-only:bg-desk`}
            />
          </label>
        )}
        {mode !== "forgot" && (
          <label className={fieldClass}>
            Password
            <input
              name="password"
              type="password"
              required
              minLength={newPassword ? 8 : undefined}
              maxLength={128}
              autoComplete={newPassword ? "new-password" : "current-password"}
              className={inputClass}
            />
            {newPassword && <span className="font-normal text-muted">At least 8 characters</span>}
          </label>
        )}
        {/* Only the few people Cloudflare is unsure about see something here. */}
        {siteKey && <div ref={box} className="empty:hidden" />}
        <p role="alert" className="font-semibold text-danger empty:hidden">
          {error}
        </p>
        <button type="submit" disabled={pending} className={buttonClass}>
          {buttons[mode]}
        </button>
      </form>
      {mode === "sign-up" && (
        <Link href="/privacy" className={tapLinkClass}>
          What we save about you
        </Link>
      )}
      {mode === "sign-in" && (
        <Link href="/forgot-password" className={tapLinkClass}>
          Forgot your password?
        </Link>
      )}
      <p className="text-muted">
        {mode === "sign-in" ? "New here? " : "Already have an account? "}
        <Link href={mode === "sign-in" ? "/sign-up" : "/sign-in"} className="underline pointer-coarse:py-3.5">
          {mode === "sign-in" ? "Create account" : "Sign in"}
        </Link>
      </p>
    </AuthPage>
  );
}

export function AuthPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-col gap-6 px-6 py-16">
      <h1 className="heading text-4xl">{title}</h1>
      {children}
    </main>
  );
}
