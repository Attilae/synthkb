import type { ReactNode } from "react";

/** A page that only says what happened and what to do next. */
export function MessagePage({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <main className="grow">
      <div className="bg-panel">
        <div className="mx-auto w-full max-w-[1400px] px-6 py-10">
          <h1 className="heading text-4xl sm:text-5xl">{title}</h1>
          <p className="mt-3 max-w-[60ch] text-lg">{text}</p>
        </div>
      </div>
      <div className="mx-auto flex w-full max-w-[1400px] flex-wrap gap-3 px-6 py-9">{children}</div>
    </main>
  );
}
