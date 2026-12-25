// Cloudflare Turnstile tells people from bots. Loaded by the Better Auth CLI through
// lib/auth.ts, so no "server-only" or "@/".

export type HumanAction = "ask" | "sign-up";

const TEST_KEY = /^[123]x0{20,}/;
const TIMEOUT = 10_000;
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const site = () => new URL(process.env.BETTER_AUTH_URL || "http://localhost:3000");

/**
 * Nothing unless both keys are set. Then visitors cannot ask, so a missing key never
 * opens the site to bots. Cloudflare's test keys let everyone in, so they only count
 * on a site without https.
 */
export function turnstileKeys(): { siteKey: string; secretKey: string } | undefined {
  const siteKey = process.env.TURNSTILE_SITE_KEY;
  const secretKey = process.env.TURNSTILE_SECRET_KEY;
  if (!siteKey || !secretKey) return undefined;
  const test = TEST_KEY.test(siteKey) || TEST_KEY.test(secretKey);
  return test && site().protocol === "https:" ? undefined : { siteKey, secretKey };
}

/** Whether Cloudflare made this token for this action here. Any doubt is a no. */
export async function isHuman(token: unknown, action: HumanAction): Promise<boolean> {
  const keys = turnstileKeys();
  if (!keys || typeof token !== "string" || !token || token.length > 2048) return false;
  try {
    // The e2e tests set their own address.
    const response = await fetch(process.env.TURNSTILE_VERIFY_URL || VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: keys.secretKey, response: token }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const result = await response.json();
    // For a test key, Cloudflare names neither the site nor the action.
    const ours =
      TEST_KEY.test(keys.secretKey) ||
      (result.action === action && result.hostname === site().hostname);
    const passed = result.success === true && ours;
    if (!passed) console.warn("Turnstile refused a token:", result["error-codes"] ?? "mismatch");
    return passed;
  } catch (error) {
    console.error("Turnstile could not be reached", error);
    return false;
  }
}
