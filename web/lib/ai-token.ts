import { SignJWT } from "jose";
import type { Role } from "./roles";

const MIN_SECRET_LENGTH = 32;

/** Someone without an account. `address` is a keyed hash, never the address itself. */
export type Visitor = { id: string; role: "visitor"; address: string };
export type Caller = { id: string; role: Role } | Visitor;

/** The token ai/src/synthkb/auth.py checks. Keep the claims in step with it. */
export async function signAiToken(caller: Caller): Promise<string> {
  const secret = process.env.AUTH_TOKEN_SECRET ?? "";
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`AUTH_TOKEN_SECRET must have at least ${MIN_SECRET_LENGTH} characters`);
  }
  return new SignJWT({
    role: caller.role,
    ...(caller.role === "visitor" && { address: caller.address }),
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(caller.id)
    .setAudience("synthkb-ai")
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(new TextEncoder().encode(secret));
}
