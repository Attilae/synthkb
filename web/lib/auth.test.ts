import { randomUUID } from "node:crypto";
import { getMigrations } from "better-auth/db/migration";
import { Client, type Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hashToken } from "./invite-plugin";
import { HUMAN_HEADER, INVITE_HEADER } from "./sign-up-headers";

const server = process.env.TEST_DATABASE_URL;
const origin = "http://localhost:3000";
const password = "correct horse battery";

const sent = vi.hoisted(() => [] as { to: string; subject: string; text: string }[]);
vi.mock("./email", () => ({
  sendEmail: async (message: (typeof sent)[number]) => void sent.push(message),
}));

vi.mock("server-only", () => ({}));

// Runs in its own temporary database, like the Python schema tests.
describe.skipIf(!server)("auth", () => {
  const name = `synthkb_test_${randomUUID().replaceAll("-", "")}`;
  let auth: (typeof import("./auth"))["auth"];

  async function onServer(sql: string) {
    const client = new Client({ connectionString: server });
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  }

  beforeAll(async () => {
    await onServer(`CREATE DATABASE ${name}`);
    const url = new URL(server!);
    url.pathname = `/${name}`;
    vi.stubEnv("DATABASE_URL", url.href);
    vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(32));
    vi.stubEnv("BETTER_AUTH_URL", origin);
    vi.stubEnv("OPEN_SIGN_UP", "true");
    ({ auth } = await import("./auth"));
    await (await getMigrations(auth.options)).runMigrations();
  });

  afterAll(async () => {
    await (auth?.options.database as Pool | undefined)?.end();
    await onServer(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    vi.unstubAllEnvs();
  });

  /** Through the HTTP handler, as a browser would. */
  function post(path: string, body: object, cookie = "", headers = {}) {
    return auth.handler(
      new Request(`${origin}/api/auth${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie, ...headers },
        body: JSON.stringify(body),
      }),
    );
  }

  const cookieOf = (response: Response) =>
    response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; ");

  const signIn = (email: string, value = password) =>
    post("/sign-in/email", { email, password: value });

  /** Open the link in the last email, as its reader would. */
  const openLink = () =>
    auth.handler(new Request(/https?:\/\/\S+/.exec(sent.at(-1)!.text)![0]));

  async function signUp(email: string) {
    const response = await post("/sign-up/email", { name: "Test", email, password });
    expect(response.status).toBe(200);
    await openLink();
    const { user } = await response.json();
    return { cookie: cookieOf(await signIn(email)), id: user.id as string };
  }

  const roleOf = async (cookie: string) =>
    (await auth.api.getSession({ headers: new Headers({ Cookie: cookie }) }))?.user.role;

  it("gives new accounts the user role", async () => {
    const { cookie } = await signUp("new@example.com");
    expect(await roleOf(cookie)).toBe("user");
  });

  it("does not let anyone sign up as admin", async () => {
    const response = await post("/sign-up/email", {
      name: "Test",
      email: "sneaky@example.com",
      password,
      role: "admin",
    });
    if (response.ok) {
      await openLink();
      expect(await roleOf(cookieOf(await signIn("sneaky@example.com")))).toBe("user");
    } else expect(response.status).toBe(400);
  });

  it("lets only admins change roles, and applies the change at once", async () => {
    const user = await signUp("user@example.com");
    const admin = await signUp("admin@example.com");
    const promote = { userId: user.id, role: "admin" };

    expect((await post("/admin/set-role", promote)).status).toBe(401);
    expect((await post("/admin/set-role", promote, user.cookie)).status).toBe(403);
    await post("/update-user", { role: "admin" }, user.cookie);
    expect(await roleOf(user.cookie)).toBe("user");

    const pool = auth.options.database as Pool;
    await pool.query(`UPDATE "user" SET role = 'admin' WHERE id = $1`, [admin.id]);
    expect((await post("/admin/set-role", promote, admin.cookie)).status).toBe(200);
    expect(await roleOf(user.cookie)).toBe("admin");
  });

  it("lets only admins block people, which ends their sessions", async () => {
    const user = await signUp("blocked@example.com");
    const other = await signUp("bystander@example.com");
    const admin = await signUp("blocker@example.com");
    const pool = auth.options.database as Pool;
    await pool.query(`UPDATE "user" SET role = 'admin' WHERE id = $1`, [admin.id]);
    const block = { userId: user.id, banReason: "Uploads spam" };

    expect((await post("/admin/ban-user", block, other.cookie)).status).toBe(403);
    expect(await roleOf(user.cookie)).toBe("user");
    expect((await post("/admin/ban-user", block, admin.cookie)).status).toBe(200);
    expect(await roleOf(user.cookie)).toBeUndefined();

    const refused = await signIn("blocked@example.com");
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ message: "This account is blocked." });
    // Someone who only guesses does not learn it.
    expect((await signIn("blocked@example.com", "wrong password")).status).toBe(401);

    expect((await post("/admin/unban-user", { userId: user.id }, admin.cookie)).status).toBe(200);
    expect((await signIn("blocked@example.com")).status).toBe(200);
  });

  it("tells assistants where to sign in, and lets nobody register one", async () => {
    const read = async (path: string) => {
      const response = await auth.handler(new Request(origin + path));
      expect(response.status).toBe(200);
      return response.json();
    };
    expect(await read("/.well-known/oauth-protected-resource/mcp")).toMatchObject({
      resource: `${origin}/mcp`,
      authorization_servers: [`${origin}/api/auth`],
      scopes_supported: ["manuals:read"],
    });
    const server = await read("/.well-known/oauth-authorization-server/api/auth");
    expect(server.client_id_metadata_document_supported).toBe(true);
    // No "openid", which would give away names and addresses.
    expect(server.scopes_supported).toEqual(["manuals:read", "offline_access"]);
    expect(server.registration_endpoint).toBeUndefined();
    const client = { redirect_uris: ["https://assistant.test/callback"] };
    expect((await post("/oauth2/register", client)).status).toBe(403);
  });

  it("does not sign tokens for sessions, which use the same keys", async () => {
    const { cookie } = await signUp("token@example.com");
    const response = await auth.handler(
      new Request(`${origin}/api/auth/token`, { headers: { Cookie: cookie } }),
    );
    expect(response.status).toBe(404);
  });

  it("lets an assistant in only for a tester who still allows it", async () => {
    const { assistantAccess, setAssistants } = await import("./users");
    const { id } = await signUp("assistant@example.com");
    const pool = auth.options.database as Pool;
    const client = "https://assistant.test/client.json";
    const access = () => assistantAccess(id, client);
    const change = (sql: string) => pool.query(`UPDATE "user" SET ${sql} WHERE id = $1`, [id]);

    expect(await access()).toBe("not_a_tester");
    await setAssistants(id, true);
    expect(await access()).toBe("disconnected");
    await pool.query(
      `INSERT INTO "oauthClient" (id, "clientId", "redirectUris") VALUES ('c1', $1, '[]')`,
      [client],
    );
    await pool.query(
      `INSERT INTO "oauthConsent" (id, "clientId", "userId", scopes, "createdAt", "updatedAt")
       VALUES ('c1', $1, $2, '[]', now(), now())`,
      [client, id],
    );
    expect(await access()).toBe("allowed");
    expect(await assistantAccess(id, "https://other.test/client.json")).toBe("disconnected");
    await change("banned = true");
    expect(await access()).toBe("blocked");
    await change(`"banExpires" = '2020-01-01'`);
    expect(await access()).toBe("allowed");
    await change(`"emailVerified" = false`);
    expect(await access()).toBe("blocked");
    expect(await assistantAccess("nobody", client)).toBe("blocked");
    await expect(setAssistants("nobody", true)).rejects.toThrow();
  });

  it("disconnects one assistant of one person", async () => {
    const { disconnect, listConnections } = await import("./connections");
    const pool = auth.options.database as Pool;
    const [a, b] = [await signUp("one@example.com"), await signUp("two@example.com")];
    for (const client of ["app-1", "app-2"]) {
      await pool.query(
        `INSERT INTO "oauthClient" (id, "clientId", name, "redirectUris") VALUES ($1, $1, $1, '[]')`,
        [client],
      );
      for (const { id } of [a, b]) {
        await pool.query(
          `INSERT INTO "oauthConsent" (id, "clientId", "userId", scopes, "createdAt", "updatedAt")
           VALUES ($1 || $2, $1, $2, '[]', now(), now())`,
          [client, id],
        );
        await pool.query(
          `INSERT INTO "oauthRefreshToken" (id, token, "clientId", "userId", scopes, "createdAt", "expiresAt")
           VALUES ($1 || $2, $1 || $2, $1, $2, '[]', now(), now())`,
          [client, id],
        );
      }
    }
    await disconnect(a.id, "app-1");
    const names = async (id: string) => (await listConnections(id)).map(({ name }) => name);
    expect(await names(a.id)).toEqual(["app-2"]);
    expect(await names(b.id)).toEqual(["app-2", "app-1"]);
    const { rows } = await pool.query(
      `SELECT "clientId", "userId" FROM "oauthRefreshToken" WHERE "clientId" = 'app-1'`,
    );
    expect(rows).toEqual([{ clientId: "app-1", userId: b.id }]);
  });

  it("does not let anyone make themselves a tester", async () => {
    const body = { name: "Test", email: "tester@example.com", password, assistants: true };
    await post("/sign-up/email", body);
    const { cookie } = await signUp("eager@example.com");
    await post("/update-user", { assistants: true }, cookie);
    const { rows } = await (auth.options.database as Pool).query(
      `SELECT FROM "user" WHERE email IN ('tester@example.com', 'eager@example.com') AND assistants`,
    );
    expect(rows).toEqual([]);
  });

  it("finds accounts by name or email, newest first", async () => {
    const { ACCOUNTS_PER_PAGE, listAccounts } = await import("./users");
    const pool = auth.options.database as Pool;
    await pool.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", role, banned, "banReason", "banExpires")
       SELECT 'find' || n, 'Find_Me ' || n, n || '@find.test', true, now() + n * interval '1 minute',
         CASE n WHEN 1 THEN 'admin' END, n IN (1, 2), 'Spam',
         CASE n WHEN 2 THEN now() - interval '1 day' END
       FROM generate_series(1, $1::int) n`,
      [ACCOUNTS_PER_PAGE + 2],
    );
    const first = await listAccounts("find_me");
    expect(first.total).toBe(ACCOUNTS_PER_PAGE + 2);
    expect(first.accounts).toHaveLength(ACCOUNTS_PER_PAGE);
    expect(first.accounts[0].id).toBe(`find${ACCOUNTS_PER_PAGE + 2}`);
    expect((await listAccounts("FIND_ME", 2)).accounts).toMatchObject([
      { id: "find2", role: "user", blocked: false },
      { id: "find1", role: "admin", blocked: true, blockReason: "Spam" },
    ]);
    expect((await listAccounts("12@FIND.test")).accounts.map(({ id }) => id)).toEqual(["find12"]);
    expect((await listAccounts("find%me")).total).toBe(0);
  });

  it("signs in with the right password only, and signs out", async () => {
    await signUp("login@example.com");
    expect((await signIn("login@example.com", "wrong password")).status).toBe(401);
    const cookie = cookieOf(await signIn("login@example.com"));
    expect(await roleOf(cookie)).toBe("user");
    expect((await post("/sign-out", {}, cookie)).status).toBe(200);
    expect(await roleOf(cookie)).toBeUndefined();
  });

  it("lets only people sign up without an invitation", async () => {
    vi.stubEnv("TURNSTILE_SITE_KEY", "site");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret");
    const verify = vi.fn(async (_: string, init: RequestInit) => {
      const { response } = JSON.parse(String(init.body));
      return Response.json({ success: response === "good", action: "sign-up", hostname: "localhost" });
    });
    vi.stubGlobal("fetch", verify);
    vi.spyOn(console, "warn").mockReturnValue();
    try {
      const body = { name: "Test", email: "person@example.com", password };
      const count = sent.length;
      for (const headers of [{}, { [HUMAN_HEADER]: "bad" }]) {
        const response = await post("/sign-up/email", body, "", headers);
        expect(response.status).toBe(403);
        expect((await response.json()).code).toBe("NOT_HUMAN");
      }
      expect(sent).toHaveLength(count);
      const response = await post("/sign-up/email", body, "", { [HUMAN_HEADER]: "good" });
      expect(response.status).toBe(200);
      expect(sent).toHaveLength(count + 1);
    } finally {
      vi.stubEnv("TURNSTILE_SITE_KEY", "");
      vi.stubEnv("TURNSTILE_SECRET_KEY", "");
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  describe("invitations", () => {
    async function invite(email: string, days = 1) {
      const token = randomUUID();
      const { adapter } = await auth.$context;
      await adapter.create({
        model: "invite",
        data: {
          email,
          tokenHash: hashToken(token),
          invitedBy: "admin",
          createdAt: new Date(),
          expiresAt: new Date(Date.now() + days * 86_400_000),
        },
      });
      return token;
    }
    const accept = (email: string, token?: string) =>
      post("/sign-up/email", { name: "Test", email, password }, "", {
        ...(token && { [INVITE_HEADER]: token }),
      });

    beforeAll(() => void vi.stubEnv("OPEN_SIGN_UP", ""));
    afterAll(() => void vi.stubEnv("OPEN_SIGN_UP", "true"));

    it("creates a confirmed account, once", async () => {
      const token = await invite("invited@example.com");
      const count = sent.length;
      expect((await accept("Invited@example.com", token)).status).toBe(200);
      expect(sent).toHaveLength(count);
      expect(await roleOf(cookieOf(await signIn("invited@example.com")))).toBe("user");
      expect((await accept("invited@example.com", token)).status).toBe(403);
    });

    it("refuses everyone else alike, whether or not they have an account", async () => {
      const other = await invite("someone@example.com");
      const old = await invite("late@example.com", -1);
      const refused = async (email: string, token?: string) => {
        const response = await accept(email, token);
        expect(response.status).toBe(403);
        return (await response.json()).code;
      };
      const count = sent.length;
      expect(await refused("invited@example.com")).toBe("INVITE_REQUIRED");
      expect(await refused("stranger@example.com")).toBe("INVITE_REQUIRED");
      expect(await refused("invited@example.com", other)).toBe("INVITE_INVALID");
      expect(await refused("stranger@example.com", other)).toBe("INVITE_INVALID");
      expect(await refused("late@example.com", old)).toBe("INVITE_INVALID");
      expect(await refused("stranger@example.com", "made up")).toBe("INVITE_INVALID");
      expect(sent).toHaveLength(count);
    });
  });

  it("asks for a confirmed address, and never repeats the name in an email", async () => {
    const email = "unconfirmed@example.com";
    const create = () => post("/sign-up/email", { name: "Buy now http://x.test", email, password });
    const created = await create();
    expect(created.headers.getSetCookie()).toEqual([]);
    expect(sent.at(-1)).toMatchObject({ to: email, subject: "Confirm your email for Synth KB" });
    const count = sent.length;
    expect((await signIn(email, "wrong password")).status).toBe(401);
    expect(sent).toHaveLength(count);
    expect((await signIn(email)).status).toBe(403);
    expect(sent).toHaveLength(count + 1);

    const again = await create();
    expect(again.status).toBe(200);
    expect(Object.keys(await again.json())).toEqual(Object.keys(await created.json()));
    expect(sent.at(-1)!.subject).toBe("You already have a Synth KB account");
    expect(sent.filter(({ to }) => to === email).map(({ text }) => text).join()).not.toContain(
      "x.test",
    );
  });

  it("replaces a forgotten password once and ends every session", async () => {
    const email = "forgot@example.com";
    const { cookie } = await signUp(email);
    const ask = (to: string) =>
      post("/request-password-reset", { email: to, redirectTo: "/reset-password" });
    const count = sent.length;
    const unknown = await ask("nobody@example.com");
    expect(sent).toHaveLength(count);
    const known = await ask(email);
    expect(await known.json()).toEqual(await unknown.json());

    const page = new URL((await openLink()).headers.get("location")!, origin);
    expect(page.pathname).toBe("/reset-password");
    const save = () =>
      post("/reset-password", {
        newPassword: "a different password",
        token: page.searchParams.get("token"),
      });
    expect((await save()).status).toBe(200);
    expect((await save()).status).toBe(400);
    expect(await roleOf(cookie)).toBeUndefined();
    expect((await signIn(email)).status).toBe(401);
    expect((await signIn(email, "a different password")).status).toBe(200);
  });
});
