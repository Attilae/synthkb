const button =
  "inline-flex min-h-12 items-center justify-center rounded-md px-5 font-semibold disabled:opacity-60";

export const buttonClass = `${button} bg-action text-white hover:bg-action-dark`;
export const outlineButtonClass = `${button} border-2 border-foreground`;
export const dangerButtonClass = `${button} bg-danger text-white hover:bg-danger-dark`;
const input =
  "min-h-12 w-full rounded-md bg-background px-3.5 py-2.5 text-base font-normal";

export const inputClass = `${input} border-[1.5px] border-control`;
/** For a field on yellow, where the grey border is too faint. */
export const strongInputClass = `${input} border-2 border-foreground`;
/** A <label> with its control below the text. */
export const fieldClass = "flex min-w-0 flex-col gap-1.5 text-label font-semibold";
export const linkClass = "text-action underline underline-offset-4 hover:text-action-dark";
/**
 * For a link on a line of its own. On touch screens it can be tapped 44 px high, and the
 * margin keeps everything around it in place.
 */
export const tapLinkClass = `${linkClass} pointer-coarse:-my-3.5 pointer-coarse:py-3.5`;
export const errorClass = "rounded-md bg-danger-pale px-4 py-3 font-semibold text-danger-dark";
