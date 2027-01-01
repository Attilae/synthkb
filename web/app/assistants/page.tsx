import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { type ReactNode, Suspense } from "react";
import { linkClass, tapLinkClass } from "@/components/styles";
import { type Connection, listConnections } from "@/lib/connections";
import { mcpResource } from "@/lib/mcp";
import { requireUser } from "@/lib/session";
import { DisconnectButton } from "./disconnect-button";

export const metadata: Metadata = { title: "Assistants | Synth KB" };

export default function AssistantsPage() {
  return (
    <main className="flex grow flex-col">
      <Suspense fallback={<p className="px-6 py-8">Loading…</p>}>
        <Assistants />
      </Suspense>
    </main>
  );
}

async function Assistants() {
  const user = await requireUser("/assistants");
  const connections = await listConnections(user.id);
  // Someone who may no longer connect assistants can still remove the ones they had.
  if (!user.assistants && connections.length === 0) notFound();
  return (
    <>
      <div className="bg-panel">
        <div className="mx-auto w-full max-w-[1400px] px-6 py-9">
          <h1 className="heading text-4xl sm:text-5xl">Ask from your own assistant</h1>
          <p className="mt-3 max-w-[60ch] text-lg">
            {user.assistants
              ? "Connect an AI assistant to Synth KB, and it can look things up in the manuals and check your rack while you talk to it."
              : "Your account cannot use assistants at the moment, so the ones below get no answers."}
          </p>
        </div>
      </div>
      <div className="mx-auto grid w-full max-w-[1400px] gap-10 px-6 py-9 lg:grid-cols-2">
        {user.assistants && <Connect address={mcpResource()} />}
        <Connected connections={connections} />
      </div>
    </>
  );
}

/** One tap or click selects all of it. */
const Copy = ({ children }: { children: string }) => (
  <code className="mt-2 block rounded-md border border-line bg-desk px-3.5 py-2.5 select-all wrap-anywhere">
    {children}
  </code>
);

const Steps = ({ title, children }: { title: string; children: ReactNode }) => (
  <div>
    <h3 className="text-lg font-bold">{title}</h3>
    <div className="mt-2 flex flex-col gap-2">{children}</div>
  </div>
);

function Connect({ address }: { address: string }) {
  return (
    <section aria-labelledby="connect" className="flex min-w-0 flex-col gap-6">
      <h2 id="connect" className="heading border-b-2 pb-3 text-2xl">
        Connect one
      </h2>
      <div>
        <p>This is the address of Synth KB for assistants:</p>
        <Copy>{address}</Copy>
      </div>
      <Steps title="Claude on the web or desktop">
        <p>
          Open{" "}
          <a
            href="https://claude.ai/customize/connectors"
            target="_blank"
            rel="noreferrer"
            className={linkClass}
          >
            your connectors
          </a>
          , choose “Add”, then “Add custom connector”, and paste the address. Then choose
          “Connect”.
        </p>
      </Steps>
      <Steps title="Claude Code">
        <p>Run these two commands in a terminal:</p>
        <Copy>{`claude mcp add --transport http --scope user synthkb ${address}`}</Copy>
        <Copy>claude mcp login synthkb</Copy>
      </Steps>
      <Steps title="Codex">
        <p>Run these two commands in a terminal:</p>
        <Copy>{`codex mcp add synthkb --url ${address}`}</Copy>
        <Copy>codex mcp login synthkb</Copy>
      </Steps>
      <p>
        Your browser opens to ask whether you allow it. Then try: “Do two Maths and a Morphagene fit
        in 84 HP?”
      </p>
      <p className="text-muted">
        Assistants can make mistakes, so open the page of the manual they name. All of yours
        together can look things up 200 times in 24 hours, 100 of them by searching.
      </p>
      <Link href="/privacy" className={tapLinkClass}>
        What we save about assistants
      </Link>
    </section>
  );
}

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

function Connected({ connections }: { connections: Connection[] }) {
  return (
    <section aria-labelledby="connected" className="min-w-0">
      <h2 id="connected" className="heading border-b-2 pb-3 text-2xl">
        Connected
      </h2>
      {connections.length === 0 && (
        <p className="py-4">Nothing yet. The assistants you allow appear here.</p>
      )}
      <ul>
        {connections.map(({ clientId, name, since }) => (
          <li
            key={clientId}
            className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b border-line py-4"
          >
            <div className="min-w-0">
              <h3 className="text-lg font-bold wrap-anywhere">{name || "Unnamed app"}</h3>
              <p className="text-muted wrap-anywhere">
                {/* Unlike its name, an app cannot choose the site it comes from. */}
                {URL.canParse(clientId) && `From ${new URL(clientId).host}. `}
                Connected {day.format(since)}
              </p>
            </div>
            <DisconnectButton client={clientId} name={name || "Unnamed app"} />
          </li>
        ))}
      </ul>
    </section>
  );
}
