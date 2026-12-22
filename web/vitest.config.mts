import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // e2e/ belongs to Playwright.
    include: ["lib/**/*.test.ts"],
  },
});
