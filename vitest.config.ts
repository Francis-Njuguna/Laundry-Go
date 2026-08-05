import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  resolve: {
    alias: {
      // See tsconfig.vitest.json — tests talk to the shared package's TS source
      // directly, so no prebuild is needed to run the suite.
      "@laundrygo/shared": path.resolve(__dirname, "packages/shared/src/index.ts"),
    },
  },
  test: {
    // Node-only suites for now: the shared state machine, the migration script and
    // the backend integration tests. Component tests would need jsdom and belong
    // with the apps rather than here.
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // mongodb-memory-server downloads and boots a real mongod on first use.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // The integration suites share one in-memory mongod via a global setup file;
    // running files in parallel against it produces cross-suite interference.
    fileParallelism: false,
  },
});
