import { auth } from "@/lib/auth";

/** How assistants find out where to sign in. Better Auth answers 404 for the rest. */
export const GET = (request: Request) => auth.handler(request);
