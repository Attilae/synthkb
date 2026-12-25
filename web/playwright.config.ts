import { defineConfig, devices } from "@playwright/test";
import { aiEnv, aiPort, aiUrl, openWebUrl, turnstilePort, webEnv, webUrl } from "./e2e/env";

const services = "uv run --locked python tests/e2e_services.py";

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  forbidOnly: Boolean(process.env.CI),
  // The tests share one review queue.
  workers: 1,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { ...devices["Desktop Chrome"], baseURL: webUrl, trace: "retain-on-failure" },
  // Started in this order: the worker needs the tables that the API's migration creates.
  webServer: [
    {
      name: "turnstile",
      command: `node e2e/turnstile.mjs ${turnstilePort}`,
      url: `http://127.0.0.1:${turnstilePort}`,
    },
    {
      name: "api",
      cwd: "../ai",
      command: `uv run --locked alembic upgrade head && ${services} api ${aiPort}`,
      url: `${aiUrl}/openapi.json`,
      env: aiEnv,
    },
    {
      name: "worker",
      cwd: "../ai",
      command: `${services} worker`,
      env: aiEnv,
    },
    {
      name: "web",
      command: `pnpm exec auth migrate --yes && pnpm build && pnpm start --port ${new URL(webUrl).port}`,
      url: webUrl,
      env: webEnv,
      timeout: 180_000,
    },
    {
      name: "open web",
      command: `pnpm start --port ${new URL(openWebUrl).port}`,
      url: openWebUrl,
      env: { ...webEnv, BETTER_AUTH_URL: openWebUrl, OPEN_SIGN_UP: "true" },
    },
  ],
});
