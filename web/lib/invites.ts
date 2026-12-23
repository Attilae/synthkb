import "server-only";

import { randomBytes } from "node:crypto";
import { auth } from "./auth";
import { sendEmail } from "./email";
import { hashToken, type Invite } from "./invite-plugin";
import { siteUrl } from "./site-url";

const DAYS = 14;

const database = async () => (await auth.$context).adapter;

export async function listInvites(): Promise<Invite[]> {
  return (await database()).findMany<Invite>({
    model: "invite",
    sortBy: { field: "createdAt", direction: "desc" },
    limit: 200,
  });
}

/** The address a link was sent to, while the link works. */
export async function invitedEmail(token: string): Promise<string | undefined> {
  const invite = await (await database()).findOne<Invite>({
    model: "invite",
    where: [{ field: "tokenHash", value: hashToken(token) }],
  });
  return invite && invite.expiresAt > new Date() ? invite.email : undefined;
}

/** Inviting someone again replaces their link. */
export async function invite(email: string, invitedBy: string): Promise<"sent" | "has_account"> {
  const { internalAdapter } = await auth.$context;
  if (await internalAdapter.findUserByEmail(email)) return "has_account";
  const token = randomBytes(32).toString("base64url");
  const adapter = await database();
  await adapter.deleteMany({ model: "invite", where: [{ field: "email", value: email }] });
  const createdAt = new Date();
  await adapter.create({
    model: "invite",
    data: {
      email,
      tokenHash: hashToken(token),
      invitedBy,
      createdAt,
      expiresAt: new Date(createdAt.getTime() + DAYS * 24 * 60 * 60 * 1000),
    },
  });
  await sendEmail({
    to: email,
    subject: "Your invitation to Synth KB",
    text:
      "You are invited to try Synth KB, which answers questions about synths and" +
      " Eurorack modules from their manuals.\n\n" +
      `Open this link to create your account:\n\n${siteUrl(`/sign-up?invite=${token}`)}\n\n` +
      `It works for ${DAYS} days, for this address only.\n`,
  });
  return "sent";
}

export async function cancelInvite(id: string): Promise<void> {
  await (await database()).delete({ model: "invite", where: [{ field: "id", value: id }] });
}
