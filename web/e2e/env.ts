// The services in ../../compose.test.yml, and settings for the servers that
// playwright.config.ts starts. None of this is read from .env, so the tests
// cannot reach a development database.
export const webUrl = "http://localhost:3100";
/** The same build, but anyone can create an account. */
export const openWebUrl = "http://localhost:3101";
export const aiPort = 8100;
export const aiUrl = `http://127.0.0.1:${aiPort}`;
export const databaseUrl = "postgresql://synthkb:synthkb@127.0.0.1:55432/synthkb";
export const authTokenSecret = "e2e-only-token-secret-0123456789abcdef";

// Mailpit keeps every email that the servers send.
export const mailUrl = "http://127.0.0.1:58025";
/** Stands in for Cloudflare, see turnstile.mjs. */
export const turnstilePort = 8101;

const mailEnv = {
  SMTP_URL: "smtp://127.0.0.1:51025",
  EMAIL_FROM: "Synth KB <hello@synthkb.test>",
};

export const webEnv = {
  ...mailEnv,
  DATABASE_URL: databaseUrl,
  BETTER_AUTH_SECRET: "e2e-only-session-secret-0123456789abcdef",
  BETTER_AUTH_URL: webUrl,
  AUTH_TOKEN_SECRET: authTokenSecret,
  AI_SERVICE_URL: aiUrl,
  TURNSTILE_SITE_KEY: "e2e-site-key",
  TURNSTILE_SECRET_KEY: "e2e-secret-key",
  TURNSTILE_VERIFY_URL: `http://127.0.0.1:${turnstilePort}/siteverify`,
};

export const aiEnv = {
  ...mailEnv,
  WEB_URL: webUrl,
  DAILY_LIMIT_USD: "1000",
  VISITOR_LIMIT_USD: "1000",
  WEB_RESEARCH_LIMIT_USD: "1000",
  DATABASE_URL: databaseUrl,
  AUTH_TOKEN_SECRET: authTokenSecret,
  S3_ENDPOINT_URL: "http://127.0.0.1:58333",
  S3_BUCKET: "synthkb",
  AWS_ACCESS_KEY_ID: "synthkb",
  AWS_SECRET_ACCESS_KEY: "synthkb-test",
  AWS_DEFAULT_REGION: "us-east-1",
};
