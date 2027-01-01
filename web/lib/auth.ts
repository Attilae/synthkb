import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins/admin";
import { jwt } from "better-auth/plugins/jwt";
import { after } from "next/server";
import { Pool } from "pg";
import { localDatabaseUrl } from "./database";
import { sendEmail } from "./email";
import { invites } from "./invite-plugin";
import { mcpResource, READ_SCOPE } from "./mcp";
import { siteUrl } from "./site-url";

const HOUR = 60 * 60;

// The Better Auth CLI loads this file, so it must not import "server-only" or
// use the "@/" alias. Pages read the session through lib/session.ts.
//
// Emails never repeat the name from the sign-up form: anyone can type an address
// that is not theirs, and the name would let them write to its owner.
export const auth = betterAuth({
  appName: "Synth KB",
  // Would sign tokens for a session with the same keys as those for assistants.
  disabledPaths: ["/token"],
  database: new Pool({
    connectionString: process.env.DATABASE_URL || localDatabaseUrl,
  }),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: HOUR,
    sendResetPassword: ({ user, url }) =>
      sendEmail({
        to: user.email,
        subject: "Choose a new Synth KB password",
        text:
          `Open this link to choose a new password:\n\n${url}\n\n` +
          "It works once, for one hour. If you did not ask for it, ignore this email.\n",
      }),
    // The form gives the same answer as for a new address, so only the owner
    // learns that the account exists.
    onExistingUserSignUp: ({ user }) =>
      sendEmail({
        to: user.email,
        subject: "You already have a Synth KB account",
        text:
          "Someone tried to create a Synth KB account with this address, but it already" +
          ` has one. If that was you, sign in here:\n\n${siteUrl("/sign-in")}\n\n` +
          `Forgot your password? Choose a new one:\n\n${siteUrl("/forgot-password")}\n\n` +
          "If it was not you, ignore this email.\n",
      }),
  },
  emailVerification: {
    sendOnSignUp: true,
    // This is how someone gets a new link; it needs the right password.
    sendOnSignIn: true,
    expiresIn: 24 * HOUR,
    // Confirming does not sign in: someone else may have chosen the password.
    autoSignInAfterVerification: false,
    sendVerificationEmail: async ({ user, url }) => {
      if (user.emailVerified) return; // by an invitation
      const link = new URL(url);
      link.searchParams.set("callbackURL", "/sign-in?confirmed=1");
      await sendEmail({
        to: user.email,
        subject: "Confirm your email for Synth KB",
        text:
          `Open this link to confirm your email address:\n\n${link}\n\n` +
          "It works for 24 hours. If you did not create an account, ignore this email.\n",
      });
    },
  },
  user: {
    additionalFields: {
      // Whether this person may connect assistants to /mcp. Admins decide, on
      // /review/people; nobody can set it while signing up.
      assistants: { type: "boolean", required: false, defaultValue: false, input: false },
    },
  },
  // Counted in Postgres so the limit holds across server instances.
  rateLimit: {
    storage: "database",
    // Each attempt can send an email to an address of someone else.
    customRules: { "/sign-up/email": { window: HOUR, max: 10 } },
  },
  advanced: {
    // Railway sets x-real-ip. Without an address, all visitors would share one
    // rate limit. Next.js sets the other one when there is no proxy.
    ipAddress: { ipAddressHeaders: ["x-real-ip", "x-forwarded-for"] },
    // Answer before the email is sent, so the time does not tell whether an
    // address has an account. Failures are logged.
    backgroundTasks: {
      handler: (task) => {
        try {
          after(() => task);
        } catch {
          // Outside a Next.js request, in the CLI and tests, it just runs.
        }
      },
    },
  },
  plugins: [
    admin({
      defaultRole: "user",
      adminRoles: ["admin"],
      // Only shown after the right password. The reason stays with the admins.
      bannedUserMessage: "This account is blocked.",
    }),
    invites(),
    // Assistants sign in with OAuth to use /mcp. Its access tokens are signed with the
    // keys of this plugin.
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      resource: mcpResource(),
      loginPage: "/sign-in",
      consentPage: "/consent",
      // Without "openid", an assistant never learns the name or address of a person.
      scopes: [READ_SCOPE, "offline_access"],
    }),
    // An assistant names itself with the address of a public document about it, so
    // nobody has to register one here.
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
  ],
});
