/**
 * Load `.env` from the project root (parent of `server/`), not from `process.cwd()`.
 * Ensures API keys work when the app is started from another working directory
 * or when `dotenv/config` would otherwise miss the file.
 */
import { config } from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const envFile = path.join(rootDir, ".env");

if (fs.existsSync(envFile)) {
  config({ path: envFile });
}
