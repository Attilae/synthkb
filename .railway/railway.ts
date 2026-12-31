// The whole Railway project. docs/deployment.md explains how to use it.
//
// Anything missing here is deleted from Railway when this is applied, so read the
// plan first. Never write a secret in this file: `shared` ones are set on Railway.
import { bucket, database, defineRailway, github, project, ref, service } from "railway/iac";

/** The public address, without https://. */
const domain: string = "synthkb.app";

const region = "europe-west4-drams3a"; // Amsterdam
const GB = 1024 ** 3;

export default defineRailway(({ shared }) => {
  if (!domain) throw new Error("Set `domain` in .railway/railway.ts first");

  // Only `main` is deployed, and only after its CI has passed.
  const source = (rootDirectory: string) =>
    github("Attilae/synthkb", { branch: "main", rootDirectory, checkSuites: true });
  const build = (folder: string) => ({
    builder: "DOCKERFILE" as const,
    dockerfilePath: "Dockerfile",
    watchPatterns: [`/${folder}/**`],
  });
  const memory = (gigabytes: number) => ({
    limitOverride: { containers: { memoryBytes: gigabytes * GB } },
  });
  const replicas = { [region]: 1 };

  // `postgres()` would create the newest version. This is the one we test with.
  const db = database("postgres", "postgres", {
    image: "ghcr.io/railwayapp-templates/postgres-ssl:17",
    defaultMountPath: "/var/lib/postgresql/data",
    region,
    volume: { region, sizeMB: 10_000, backupSchedules: ["DAILY", "WEEKLY"] },
  });
  const manuals = bucket("manuals", { region: "ams" });

  const aiEnv = {
    DATABASE_URL: db.env.DATABASE_URL,
    S3_BUCKET: ref(manuals, "BUCKET"),
    S3_ENDPOINT_URL: ref(manuals, "ENDPOINT"),
    S3_ADDRESSING_STYLE: "virtual",
    AWS_ACCESS_KEY_ID: ref(manuals, "ACCESS_KEY_ID"),
    AWS_SECRET_ACCESS_KEY: ref(manuals, "SECRET_ACCESS_KEY"),
    AWS_DEFAULT_REGION: ref(manuals, "REGION"),
    OPENROUTER_API_KEY: shared.OPENROUTER_API_KEY,
    VOYAGE_API_KEY: shared.VOYAGE_API_KEY,
    DAILY_LIMIT_USD: "1",
    // The part of it that visitors without an account may use.
    VISITOR_LIMIT_USD: "0.25",
    WEB_RESEARCH_LIMIT_USD: "0.5",
    // Numbers about each answer, without any text. Nothing is sent while these are empty.
    LANGFUSE_SECRET_KEY: shared.LANGFUSE_SECRET_KEY,
    LANGFUSE_PROJECT_ID: shared.LANGFUSE_PROJECT_ID,
  };

  // No public address: only the web app calls it, over the private network.
  const api = service("api", {
    source: source("ai"),
    build: build("ai"),
    preDeploy: "alembic upgrade head",
    healthcheck: "/health",
    replicas,
    // An answer can take a minute. It reads one uploaded PDF at a time, which may
    // use 2 GB.
    deploy: { drainingSeconds: 90, ...memory(3) },
    env: {
      ...aiEnv,
      PORT: "8000",
      // Made on the first deploy and kept.
      AUTH_TOKEN_SECRET: { generator: "${{secret(64)}}" },
    },
  });

  const worker = service("worker", {
    source: source("ai"),
    build: build("ai"),
    start: "kb worker",
    replicas,
    // Time to finish the current manual. Reading a PDF may use 2 GB.
    deploy: { drainingSeconds: 300, restartPolicyType: "ALWAYS", ...memory(3) },
    env: {
      ...aiEnv,
      SMTP_URL: shared.SMTP_URL,
      EMAIL_FROM: shared.EMAIL_FROM,
      WEB_URL: `https://${domain}`,
    },
  });

  const web = service("web", {
    source: source("web"),
    build: build("web"),
    preDeploy: "node_modules/.bin/auth migrate --yes",
    healthcheck: "/api/health",
    replicas,
    deploy: { drainingSeconds: 30, ...memory(1) },
    domains: [{ domain, port: 3000 }],
    env: {
      PORT: "3000",
      DATABASE_URL: db.env.DATABASE_URL,
      BETTER_AUTH_SECRET: { generator: "${{secret(64)}}" },
      BETTER_AUTH_URL: `https://${domain}`,
      AUTH_TOKEN_SECRET: api.env.AUTH_TOKEN_SECRET,
      AI_SERVICE_URL: `http://${api.env.RAILWAY_PRIVATE_DOMAIN}:8000`,
      SMTP_URL: shared.SMTP_URL,
      EMAIL_FROM: shared.EMAIL_FROM,
      OPEN_SIGN_UP: "true",
      // Without these, visitors must sign in to ask, and sign-up has no check for bots.
      TURNSTILE_SITE_KEY: shared.TURNSTILE_SITE_KEY,
      TURNSTILE_SECRET_KEY: shared.TURNSTILE_SECRET_KEY,
    },
  });

  return project("synth-kb", { resources: [db, manuals, api, worker, web] });
});
