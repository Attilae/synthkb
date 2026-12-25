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
      "We save your name, your email address, a scrambled form of your password, and what you ask, upload, request and vote for. When you sign in we also save your network address and the name of your browser.",
      "When you use Research, we save its result and the values you approved. Until it is finished we also save every step, so that it can go on later. We delete the steps when it is finished, or after a week without a reply from you.",
    ],
  },
  {
    title: "Who reads your questions",
    text: [
      "Your question is sent to companies that run AI models, to search the manuals and write the answer. We do not send your name or email address with it. Leave personal details out of your questions.",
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
