const pages = /^\/(items\/\d{1,15}|answers\/\d{1,15}|research(\/\d{1,15})?|racks(\/(new|\d{1,15}(\/patches\/\d{1,15})?))?|requests|assistants|upload|review(\/(specs|requests|people|usage|manuals\/\d{1,15}))?)?$/;

/**
 * A page of this site to return to after signing in, or nothing. A list of our own
 * pages, so that a link can never send someone to another site.
 */
export function nextPath(value: unknown): string | undefined {
  return typeof value === "string" && pages.test(value) ? value : undefined;
}

/** The home page is where signing in leads anyway. */
export const withNext = (page: string, next: string) =>
  nextPath(next) && next !== "/" ? `${page}?next=${encodeURIComponent(next)}` : page;

export const signInPath = (next: string) => withNext("/sign-in", next);
export const signUpPath = (next: string) => withNext("/sign-up", next);
