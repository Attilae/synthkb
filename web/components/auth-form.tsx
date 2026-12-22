"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";
import { buttonClass, fieldClass, inputClass } from "./styles";

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const signUp = mode === "sign-up";
  const title = signUp ? "Create account" : "Sign in";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    setPending(true);
    setError(undefined);
    try {
      const result = signUp
        ? await authClient.signUp.email({ name: String(form.get("name")), email, password })
        : await authClient.signIn.email({ email, password });
      if (result.error) {
        setError(
          result.error.status === 429
            ? "Too many attempts. Wait a moment and try again."
            : (result.error.message ?? "Something went wrong. Try again."),
        );
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-sm flex-col gap-6 px-6 py-16">
      <h1 className="heading text-4xl">{title}</h1>
      {/* POST, so a submit before the script loads never puts the password in the URL. */}
      <form method="post" onSubmit={submit} className="flex flex-col gap-5">
        {signUp && (
          <label className={fieldClass}>
            Name
            <input name="name" required maxLength={100} autoComplete="name" className={inputClass} />
          </label>
        )}
        <label className={fieldClass}>
          Email
          <input name="email" type="email" required autoComplete="email" className={inputClass} />
        </label>
        <label className={fieldClass}>
          Password
          <input
            name="password"
            type="password"
            required
            minLength={signUp ? 8 : undefined}
            maxLength={128}
            autoComplete={signUp ? "new-password" : "current-password"}
            aria-describedby={signUp ? "password-hint" : undefined}
            className={inputClass}
          />
          {signUp && (
            <span id="password-hint" className="font-normal text-muted">
              At least 8 characters
            </span>
          )}
        </label>
        <p role="alert" className="font-semibold text-danger empty:hidden">
          {error}
        </p>
        <button
          type="submit"
          disabled={pending}
          className={buttonClass}
        >
          {title}
        </button>
      </form>
      <p className="text-muted">
        {signUp ? "Already have an account? " : "New here? "}
        <Link href={signUp ? "/sign-in" : "/sign-up"} className="underline">
          {signUp ? "Sign in" : "Create account"}
        </Link>
      </p>
    </main>
  );
}
