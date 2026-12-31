import type { Metadata } from "next";
import { linkClass } from "@/components/styles";

export const metadata: Metadata = { title: "Privacy | Synth KB" };

const sections = [
  {
    title: "Asking without an account",
    text: [
      "We save your question and its answer, and a cookie with a random number so that this browser can open the answer again. The cookie lasts 30 days.",
      "To limit how many questions come from one place, we save a scrambled form of your network address with each question. We erase it after a day.",
    ],
  },
  {
    title: "The check against bots",
    text: [
      "When you start to type a question without an account, or create an account, your browser loads Cloudflare Turnstile. Cloudflare then sees your network address and details of your browser. When you are signed in, it is not used for asking.",
    ],
  },
  {
    title: "Your account",
    text: [
      "We save your name, your email address, a scrambled form of your password, and what you ask, upload, request and vote for. When you sign in we also save your network address and the name of your browser. If we block your account, we save the reason.",
      "When you use Research, we save its result and the values you approved. Until it is finished we also save every step, so that it can go on later. We delete the steps when it is finished, or after a week without a reply from you.",
      "When you save a rack, we save its modules, its size and its power supply, and the patches suggested for it. Deleting the rack deletes them too. A rack you do not save stays in your browser until you close the tab.",
    ],
  },
  {
    title: "Assistants you connect",
    text: [
      "When you connect an assistant, such as Claude, we save which one it is and that you allowed it. It does not get your name, your email address or your questions on this site.",
      "To limit how much it uses, we save which tool it used and when. We delete that after a day. Disconnecting an assistant deletes its access at once. We do not save what it searched for, but we send that to a company that runs AI models, to search the manuals.",
      "What we answer goes to the assistant, and the company behind it handles that by its own rules.",
    ],
  },
  {
    title: "Who reads your questions",
    text: [
      "Your question is sent to companies that run AI models, to search the manuals and write the answer. For patch suggestions we send the modules of your rack and what you wish for. We do not send your name or email address with either. Leave personal details out of your questions.",
      "When you use Research and the manuals do not answer your question, an AI model turns it into searches of the web. Those go to the search company Exa, through OpenRouter, without your name or email address.",
      "We use Langfuse to see how well the site works. For each answer it gets the cost, the time it took, whether it worked, and the number we saved it under. It does not get your question, the answer, or anything about you.",
    ],
  },
];

export default function Page() {
  return (
    <main className="mx-auto w-full max-w-[1400px] px-6 py-10">
      <h1 className="heading text-4xl sm:text-5xl">Privacy</h1>
      <p className="mt-3 max-w-[60ch] text-lg">
        What Synth KB saves about you, and who else sees it.
      </p>
      {sections.map(({ title, text }) => (
        <section key={title} className="mt-9 max-w-[65ch]">
          <h2 className="heading text-2xl">{title}</h2>
          {text.map((paragraph) => (
            <p key={paragraph} className="mt-3">
              {paragraph}
            </p>
          ))}
        </section>
      ))}
      <p className="mt-9">
        <a
          href="https://www.cloudflare.com/turnstile-privacy-policy/"
          rel="noreferrer"
          className={linkClass}
        >
          Cloudflare on Turnstile and privacy
        </a>
      </p>
    </main>
  );
}
