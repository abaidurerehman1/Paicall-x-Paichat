import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// PLT-13: the release browser errors are tagged with (same format as the server's APP_RELEASE).
const appRelease = (() => {
  let version = "unknown";
  try {
    version = fs.readFileSync(path.resolve(__dirname, "VERSION"), "utf8").trim() || version;
  } catch {
    // no VERSION file: keep "unknown"
  }
  const build = process.env.BUILD_NUMBER?.trim();
  return build && build !== "dev" ? `${version}+${build}` : version;
})();

export default defineConfig({
  plugins: [
    react(),
  ],
  define: {
    __APP_RELEASE__: JSON.stringify(appRelease),
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "client", "src"),
      "@shared": path.resolve(__dirname, "shared"),
      // Phosphor icons under legacy lucide import names (see client/src/lib/lucide-react.tsx)
      "lucide-react": path.resolve(__dirname, "client", "src", "lib", "lucide-react.tsx"),
    },
  },
  root: path.resolve(__dirname, "client"),
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
  },
  server: {
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});
