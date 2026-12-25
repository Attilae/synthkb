import { createHash } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { HUMAN_HEADER, INVITE_HEADER } from "./sign-up-headers";
import { isHuman, turnstileKeys } from "./turnstile";

// Loaded by the Better Auth CLI through lib/auth.ts, so no "server-only" or "@/".

/** Only pending ones: an invitation is deleted once its account exists. */
export type Invite = {
  id: string;
  email: string;
  tokenHash: string;
  invitedBy: string;
  expiresAt: Date;
  createdAt: Date;
};

const SIGN_UP = "/sign-up/email";

/** Invite-only unless this is set, so forgetting it never opens the site. */
export const signUpIsOpen = () => process.env.OPEN_SIGN_UP === "true";

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * The link in an invitation proves who owns the address, so that account needs no
 * other confirmation. Sign-up without a valid link is refused before the address is
 * looked at, so it does not tell who has an account or an invitation.
 */
export const invites = () =>
  ({
    id: "invites",
    schema: {
      invite: {
        fields: {
          email: { type: "string", required: true, unique: true },
          tokenHash: { type: "string", required: true, unique: true },
          invitedBy: { type: "string", required: true },
          expiresAt: { type: "date", required: true },
          createdAt: { type: "date", required: true },
        },
      },
    },
    hooks: {
      before: [
        {
          matcher: ({ path }) => path === SIGN_UP,
          handler: createAuthMiddleware(async (ctx) => {
            const token = ctx.headers?.get(INVITE_HEADER);
            if (!token) {
              if (!signUpIsOpen()) {
                throw new APIError("FORBIDDEN", {
                  code: "INVITE_REQUIRED",
                  message: "You need an invitation to create an account.",
                });
              }
              // Every sign-up sends an email, so bots must not get this far.
              if (turnstileKeys() && !(await isHuman(ctx.headers?.get(HUMAN_HEADER), "sign-up"))) {
                throw new APIError("FORBIDDEN", {
                  code: "NOT_HUMAN",
                  message: "We could not check that you are not a bot. Try again.",
                });
              }
              return;
            }
            const invite = await ctx.context.adapter.findOne<Invite>({
              model: "invite",
              where: [{ field: "tokenHash", value: hashToken(token) }],
            });
            const email = String(ctx.body?.email).toLowerCase();
            if (!invite || invite.expiresAt < new Date() || invite.email !== email) {
              throw new APIError("FORBIDDEN", {
                code: "INVITE_INVALID",
                message: "This invitation has expired or was already used.",
              });
            }
          }),
        },
      ],
    },
    init: () => ({
      options: {
        databaseHooks: {
          user: {
            create: {
              // The hook above has checked the token by now.
              before: async (user, ctx) =>
                ctx?.path === SIGN_UP && ctx.headers?.get(INVITE_HEADER)
                  ? { data: { ...user, emailVerified: true } }
                  : undefined,
              after: async (user, ctx) => {
                await ctx?.context.adapter.deleteMany({
                  model: "invite",
                  where: [{ field: "email", value: user.email }],
                });
              },
            },
          },
        },
      },
    }),
  }) satisfies BetterAuthPlugin;
