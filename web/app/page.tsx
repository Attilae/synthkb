import Link from "next/link";
import { outlineButtonClass } from "@/components/styles";

export default function Home() {
  return (
    <main className="bg-panel">
      <div className="mx-auto flex w-full max-w-[1400px] flex-col items-start gap-5 px-6 py-16">
        <h1 className="heading text-5xl">Synth KB</h1>
        <p className="max-w-[60ch] text-lg">
          A reviewed knowledge base for synthesizers and Eurorack modules. Asking questions comes
          next; for now you can add manuals.
        </p>
        <Link href="/upload" className={outlineButtonClass}>
          Upload a manual
        </Link>
      </div>
    </main>
  );
}
