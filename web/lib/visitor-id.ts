import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";

const MIN_SECRET_LENGTH = 32;

function sign(purpose: string, value: string): string {
  const secret = process.env.BETTER_AUTH_SECRET ?? "";
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`BETTER_AUTH_SECRET must have at least ${MIN_SECRET_LENGTH} characters`);
  }
  // The purpose keeps these apart from each other and from Better Auth's own use.
  return createHmac("sha256", secret).update(`synthkb ${purpose}\0${value}`).digest("hex");
}

/** The value of the cookie: a random id that nobody can choose for themselves. */
export function newVisitorCookie(): string {
  const id = randomUUID();
  return `${id}.${sign("visitor", id)}`;
}

/** The id as the AI service knows it, or nothing if the cookie was not made by us. */
export function readVisitorCookie(cookie: string | undefined): string | undefined {
  const match = /^([0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(cookie ?? "");
  if (!match) return undefined;
  const [, id, signature] = match;
  const valid = timingSafeEqual(Buffer.from(signature), Buffer.from(sign("visitor", id)));
  return valid ? `visitor:${id}` : undefined;
}

/** One IPv4 address, or the /64 block that one IPv6 connection usually gets. */
export function network(address: string): string {
  const plain = address.trim().replace(/%.*$/, "").replace(/^::ffff:(?=\d+\.)/i, "");
  if (isIPv4(plain)) return plain;
  // Everyone without a readable address shares one limit.
  if (!isIPv6(plain)) return "unknown";
  // The URL parser writes every IPv6 address in one short form.
  const [start, end] = new URL(`http://[${plain}]`).hostname.slice(1, -1).split("::");
  const groups = start ? start.split(":") : [];
  const last = end ? end.split(":") : [];
  while (groups.length + last.length < 8) groups.push("0");
  return `${[...groups, ...last].slice(0, 4).join(":")}::/64`;
}

/** Proves nothing about the address to anyone who does not have the secret. */
export function hashAddress(headers: Headers): string {
  // The same headers as in lib/auth.ts.
  const address = headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0];
  return sign("address", network(address ?? ""));
}
