const button =
  "inline-flex min-h-12 items-center justify-center rounded-md px-5 font-semibold disabled:opacity-60";

export const buttonClass = `${button} bg-action text-white hover:bg-action-dark`;
export const outlineButtonClass = `${button} border-2 border-foreground`;
export const dangerButtonClass = `${button} bg-danger text-white hover:bg-danger-dark`;
export const inputClass =
  "min-h-12 w-full rounded-md border-[1.5px] border-[#7c8087] bg-background px-3.5 py-2.5 text-base font-normal";
/** A <label> with its control below the text. */
export const fieldClass = "flex min-w-0 flex-col gap-1.5 text-[15px] font-semibold";
export const linkClass = "text-action underline underline-offset-4 hover:text-action-dark";
export const errorClass = "rounded-md bg-danger-pale px-4 py-3 font-semibold text-danger-dark";
