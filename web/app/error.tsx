"use client";

import Link from "next/link";
import { MessagePage } from "@/components/message-page";
import { buttonClass, outlineButtonClass } from "@/components/styles";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <MessagePage
      title="This page isn't working right now"
      text="Something went wrong on our side. Try again in a moment."
    >
      <button type="button" onClick={() => retry()} className={buttonClass}>
        Try again
      </button>
      <Link href="/" className={outlineButtonClass}>
        Browse manuals
      </Link>
    </MessagePage>
  );
}
