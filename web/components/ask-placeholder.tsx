/** Looks like AskForm and is as tall, so nothing moves when the form arrives. */
export function AskPlaceholder({ label }: { label: string }) {
  return (
    <div aria-hidden="true">
      <span className="text-label font-semibold">{label}</span>
      <div className="mt-1.5 flex flex-col gap-3 sm:flex-row">
        <div className="min-h-14 w-full rounded-md border-2 border-foreground bg-background" />
        <div className="min-h-14 shrink-0 rounded-md bg-action opacity-60 sm:min-w-30" />
      </div>
      <div className="mt-3 min-h-6" />
    </div>
  );
}
