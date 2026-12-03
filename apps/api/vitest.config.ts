import { defineConfig } from "vitest/config";

// Database-backed tests share one throwaway Postgres database and clean up
// their own rows, so run them one file at a time to keep counts deterministic.
const databaseTestsEnabled = Boolean(process.env.TEST_DATABASE_URL);

export default defineConfig({
  test: {
    maxWorkers: databaseTestsEnabled ? 1 : 4,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
