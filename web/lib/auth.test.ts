import { randomUUID } from "node:crypto";
import { getMigrations } from "better-auth/db/migration";
import { Client, type Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const server = process.env.TEST_DATABASE_URL;
const origin = "http://localhost:3000";
const password = "correct horse battery";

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
    ({ auth } = await import("./auth"));
    await (await getMigrations(auth.options)).runMigrations();
  });

  afterAll(async () => {
    await (auth?.options.database as Pool | undefined)?.end();
    await onServer(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    vi.unstubAllEnvs();
  });

  /** Through the HTTP handler, as a browser would. */
  function post(path: string, body: object, cookie = "") {
    return auth.handler(
      new Request(`${origin}/api/auth${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie },
        body: JSON.stringify(body),
      }),
    );
  }

  const cookieOf = (response: Response) =>
    response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; ");

  async function signUp(email: string) {
    const response = await post("/sign-up/email", { name: "Test", email, password });
    expect(response.status).toBe(200);
    return { cookie: cookieOf(response), id: (await response.json()).user.id as string };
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
    if (response.ok) expect(await roleOf(cookieOf(response))).toBe("user");
    else expect(response.status).toBe(400);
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

  it("signs in with the right password only, and signs out", async () => {
    await signUp("login@example.com");
    const attempt = (value: string) =>
      post("/sign-in/email", { email: "login@example.com", password: value });
    expect((await attempt("wrong password")).status).toBe(401);
    const cookie = cookieOf(await attempt(password));
    expect(await roleOf(cookie)).toBe("user");
    expect((await post("/sign-out", {}, cookie)).status).toBe(200);
    expect(await roleOf(cookie)).toBeUndefined();
  });
});
