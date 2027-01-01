"use client";

import Link from "next/link";
import { useActionState, useEffect, useId, useRef } from "react";
import { ask, type AskState } from "@/app/answers/actions";
import { askError, MAX_QUESTION, VISITOR_QUESTIONS } from "@/lib/answers";
import { signInPath, signUpPath } from "@/lib/next-path";
import { forget, recall, remember } from "@/lib/return-to";
import { buttonClass, errorClass, strongInputClass } from "./styles";
import { useHuman } from "./use-human";

type Props = {
  label: string;
  path: string;
  signedIn: boolean;
  canSignUp: boolean;
  /** For the check that lets visitors ask. Without it they must sign in. */
  siteKey?: string;
  itemId?: number;
  rackId?: number;
  question?: string;
  placeholder?: string;
  questionsLeft?: number | null;
};

const strongLink = "font-semibold underline underline-offset-4";

/** Use AskBox, which fills in who is asking. */
export function AskForm({
  label,
  path,
  signedIn,
  canSignUp,
  siteKey,
  itemId,
  rackId,
  question,
  placeholder,
  questionsLeft,
}: Props) {
  const { box, prepare, check } = useHuman(siteKey, "ask");
  async function askAsVisitor(state: AskState, form: FormData): Promise<AskState> {
    const token = await check();
    if (!token) {
      const typed = String(form.get("question") ?? "");
      return { error: askError("not_human"), question: typed, needsAccount: true };
    }
    form.set("token", token);
    return ask(state, form);
  }
  const [state, action, pending] = useActionState(signedIn ? ask : askAsVisitor, {});
  const canAsk = signedIn || siteKey !== undefined;
  // Next.js can keep the previous page in the DOM, so a fixed id would repeat.
  const id = useId();
  const input = useRef<HTMLInputElement>(null);

  // Back from signing in: put the question in the field, but let the person send it.
  useEffect(() => {
    if (!signedIn) return;
    const kept = recall();
    if (kept?.path !== path) return;
    forget();
    const field = input.current;
    if (field && kept.question && field.value === field.defaultValue) field.value = kept.question;
  }, [signedIn, path]);

  const keep = () => remember(path, input.current?.value || undefined);
  const signIn = (text: string) => (
    <Link href={signInPath(path)} onClick={keep} className={strongLink}>
      {text}
    </Link>
  );
  const account = canSignUp ? (
    <>
      <Link href={signUpPath(path)} onClick={keep} className={strongLink}>
        Create an account
      </Link>{" "}
      or {signIn("sign in")}
    </>
  ) : (
    signIn("Sign in")
  );

  function note() {
    if (signedIn || pending || state.error) return null;
    if (!canAsk) return <>{signIn("Sign in")} to ask. Browsing is open to everyone.</>;
    if (questionsLeft === 0) {
      return <>That was your last question today without an account. {account} to ask more.</>;
    }
    if (questionsLeft) return `You can ask ${questionsLeft} more today without an account.`;
    return (
      <>
        Ask {VISITOR_QUESTIONS} a day without an account.{" "}
        <Link href="/privacy" className="underline underline-offset-4">
          Privacy
        </Link>
      </>
    );
  }

  return (
    <form action={action}>
      <label htmlFor={id} className="text-label font-semibold">
        {label}
      </label>
      <div className="mt-1.5 flex flex-col gap-3 sm:flex-row">
        <input
          ref={input}
          id={id}
          name="question"
          type="text"
          required
          minLength={3}
          maxLength={MAX_QUESTION}
          autoComplete="off"
          enterKeyHint="send"
          placeholder={placeholder}
          // A new key, so the field takes the question back after an error.
          key={state.question}
          defaultValue={state.question ?? question}
          disabled={!canAsk}
          onFocus={prepare}
          className={`${strongInputClass} min-h-14 text-lg disabled:opacity-60`}
        />
        {itemId !== undefined && <input type="hidden" name="item_id" value={itemId} />}
        {rackId !== undefined && <input type="hidden" name="rack_id" value={rackId} />}
        <button
          type="submit"
          disabled={pending || !canAsk}
          className={`${buttonClass} min-h-14 shrink-0 sm:min-w-30`}
        >
          {pending ? "Asking…" : "Ask"}
        </button>
      </div>
      {/* Always there, so a message does not push the page down. Keep AskPlaceholder as tall. */}
      <div className="mt-3 min-h-6">
        {/* Only the few people Cloudflare is unsure about see something here. */}
        {siteKey && <div ref={box} />}
        <p className="empty:hidden">{note()}</p>
        <p role="status" className="empty:hidden">
          {pending && "Reading the manuals. This takes a few seconds."}
        </p>
        <p role="alert" className={`empty:hidden ${errorClass}`}>
          {!pending && state.error}
          {!pending && state.needsAccount && <> {account} to go on. We keep your question for you.</>}
        </p>
      </div>
    </form>
  );
}
