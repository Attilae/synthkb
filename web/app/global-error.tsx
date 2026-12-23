"use client";

import { MessagePage } from "@/components/message-page";
import { buttonClass } from "@/components/styles";
import { archivo } from "./font";
import "./globals.css";

/** Replaces the whole document when the layout fails, for example without a database. */
export default function GlobalError() {
  return (
    <html lang="en" className={`${archivo.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <title>Synth KB</title>
        <MessagePage
          title="Synth KB isn't working right now"
          text="Something went wrong on our side. Try again in a moment."
        >
          {/* The layout failed too, so load everything again. */}
          <button type="button" onClick={() => location.reload()} className={buttonClass}>
            Try again
          </button>
        </MessagePage>
      </body>
    </html>
  );
}
