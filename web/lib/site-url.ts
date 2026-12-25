/** An absolute link for an email. */
export function siteUrl(path: string): string {
  return new URL(path, process.env.BETTER_AUTH_URL || "http://localhost:3000").href;
}
