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
  },
});
