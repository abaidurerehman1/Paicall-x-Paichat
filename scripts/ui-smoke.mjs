/**
 * Dependency-free render smoke test for the layout primitives.
 *
 * Bundles scripts/__ui-smoke-entry.tsx with esbuild (already a project
 * dependency), supplying the same @ / lucide-react aliases that Vite uses,
 * then imports the bundle so its assertions run under Node. No Vitest/jsdom
 * needed — components render via react-dom/server's renderToStaticMarkup.
 *
 * Run: node scripts/ui-smoke.mjs   (or: npm run test:ui)
 */
import { build } from "esbuild";
import { fileURLToPath, pathToFileURL } from "url";
import path from "path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Emit inside the project so Node resolves the external react/react-dom from
// the repo's node_modules (node_modules/.cache is gitignored with node_modules).
const outfile = path.join(root, "node_modules", ".cache", "ui-smoke", "bundle.mjs");

const alias = {
  "@": path.join(root, "client", "src"),
  "@shared": path.join(root, "shared"),
  "@assets": path.join(root, "attached_assets"),
  "lucide-react": path.join(root, "client", "src", "lib", "lucide-react.tsx"),
};

// Every route's page compiles: build the whole client (all lazy route chunks) in memory.
// Any unresolved import or syntax error in a page fails the run.
const assetLoaders = Object.fromEntries(
  [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico", ".mp4", ".webm", ".mp3", ".wav", ".woff", ".woff2", ".ttf", ".css"].map((ext) => [ext, "empty"]),
);
const app = await build({
  entryPoints: [path.join(root, "client", "src", "main.tsx")],
  bundle: true,
  write: false,
  splitting: true,
  format: "esm",
  outdir: path.join(root, "node_modules", ".cache", "ui-smoke", "app"),
  jsx: "automatic",
  packages: "external",
  metafile: true,
  logLevel: "error",
  loader: assetLoaders,
  alias,
});
console.log(`  ok  - the client compiles: every route's page builds (${Object.keys(app.metafile.outputs).length} chunks)`);

await build({
  entryPoints: [path.join(root, "scripts/__ui-smoke-entry.tsx")],
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  // Keep node_modules (react, react-dom, phosphor, clsx, …) external so Node
  // resolves them natively; only repo files + the aliased shim get bundled.
  packages: "external",
  outfile,
  logLevel: "warning",
  alias,
});

await import(pathToFileURL(outfile).href);
process.exit(process.exitCode ?? 0);
