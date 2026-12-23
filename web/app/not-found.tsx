import type { Metadata } from "next";
import Link from "next/link";
import { MessagePage } from "@/components/message-page";
import { buttonClass, outlineButtonClass } from "@/components/styles";

export const metadata: Metadata = { title: "Page not found | Synth KB" };

/** Next.js sends this with every page, so keep client components out of it. */
export default function NotFound() {
  return (
    <MessagePage
      title="This page could not be found"
      text="The address may be wrong, or the page may be gone. An answer only opens for the person who asked."
    >
      <Link href="/" className={buttonClass}>
        Browse manuals
      </Link>
      <Link href="/requests" className={outlineButtonClass}>
        Request a manual
      </Link>
    </MessagePage>
  );
}
