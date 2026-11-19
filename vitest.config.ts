import { defineConfig } from "vitest/config";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Server-side test config, separate from the client's vite.config.ts (which sets root:
// 'client' and is React/build-focused). Only resolves the same "@shared" alias the server
// code actually uses - "@" (client) isn't needed for server/mcp tests.
export default defineConfig({
  resolve: {
    alias: {
      "@shared": path.resolve(__dirname, "shared"),
    },
    // TypeScript first, as the server runtime (tsx) resolves: shared/schema.js is an old compiled copy of schema.ts.
    extensions: [".ts", ".tsx", ".mts", ".js", ".mjs", ".json"],
  },
  test: {
    include: ["server/**/*.test.ts"],
    environment: "node",
    // Coverage instrumentation and CI machines are slower than a dev laptop; 5 s timed out there.
    testTimeout: 20_000,
    // PLT-12: `npx vitest run --coverage` (CI does this). Report in coverage/ (git-ignored).
    coverage: {
      provider: "v8",
      include: ["server/**/*.ts", "shared/**/*.ts"],
      exclude: ["**/*.test.ts", "server/tests/**", "server/mcp/tests/**", "**/*.d.ts"],
      reporter: ["text-summary", "json-summary", "html"],
      reportsDirectory: "coverage",
      // The run fails below these. Overall: a floor at the level of Nov 2026 (most server code is
      // exercised by tests/e2e, which this does not measure) — raise it as tests are added, never
      // lower it. New modules are held to a real bar.
      thresholds: {
        lines: 9,
        statements: 9,
        functions: 12,
        branches: 10,
        "server/observability/**": { lines: 85, statements: 85, functions: 85, branches: 65 },
      },
    },
  },
});
