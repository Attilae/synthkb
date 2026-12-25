import { signUpIsOpen } from "@/lib/invite-plugin";
import { getCurrentUser } from "@/lib/session";
import { turnstileKeys } from "@/lib/turnstile";
import { AskForm } from "./ask-form";

type Props = {
  label: string;
  /** The page it is on, to come back to after signing in. */
  path: string;
  /** Ask about this item only. */
  itemId?: number;
  /** Ask about the modules in this rack only. */
  rackId?: number;
  question?: string;
  placeholder?: string;
  /** How many more questions a visitor has, once they have asked one. */
  questionsLeft?: number | null;
};

/** The question box for whoever is looking. Needs a <Suspense> boundary above it. */
export async function AskBox(props: Props) {
  const signedIn = (await getCurrentUser()) !== null;
  return (
    <AskForm
      // Signing in starts a new form, without the message that asked for it.
      key={`${props.path} ${signedIn}`}
      {...props}
      signedIn={signedIn}
      canSignUp={signUpIsOpen()}
      siteKey={signedIn ? undefined : turnstileKeys()?.siteKey}
    />
  );
}
