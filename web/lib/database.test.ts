import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { localDatabaseUrl } from "./database";

describe("local database", () => {
  it("matches the pgvector compose service", () => {
    const compose = readFileSync(resolve(import.meta.dirname, "../../compose.yml"), "utf8");
    const initSql = readFileSync(
      resolve(import.meta.dirname, "../../docker/postgres/init.sql"),
      "utf8",
    );

    expect(compose).toContain("pgvector/pgvector:pg17");
    expect(initSql).toContain("CREATE EXTENSION IF NOT EXISTS vector;");
    expect(localDatabaseUrl).toBe("postgresql://synthkb:synthkb@localhost:5432/synthkb");
  });
});
