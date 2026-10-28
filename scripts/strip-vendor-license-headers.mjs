/**
 * Removes the standardized Diploy / Envato / CodeCanyon file header from source files.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

const BLOCK =
  `/**
 * ============================================================
 * © 2025 Diploy — a brand of Bisht Technologies Private Limited
 * Original Author: BTPL Engineering Team
 * Website: https://diploy.in
 * Contact: cs@diploy.in
 *
 * Distributed under the Envato / CodeCanyon License Agreement.
 * Licensed to the purchaser for use as defined by the
 * Envato Market (CodeCanyon) Regular or Extended License.
 *
 * You are NOT permitted to redistribute, resell, sublicense,
 * or share this source code, in whole or in part.
 * Respect the author's rights and Envato licensing terms.
 * ============================================================
 */
`;

const USE_STRICT_SINGLE = "'use strict';\n";
const USE_STRICT_DOUBLE = '"use strict";\n';

const exts = new Set([".ts", ".tsx", ".css"]);
const skip = new Set(["node_modules", "dist", ".git"]);

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    if (skip.has(name)) continue;
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (exts.has(path.extname(name))) out.push(p);
  }
  return out;
}

function stripOnce(s) {
  if (s.startsWith(BLOCK)) return s.slice(BLOCK.length);
  if (s.startsWith(USE_STRICT_SINGLE + BLOCK))
    return USE_STRICT_SINGLE + s.slice(USE_STRICT_SINGLE.length + BLOCK.length);
  if (s.startsWith(USE_STRICT_DOUBLE + BLOCK))
    return USE_STRICT_DOUBLE + s.slice(USE_STRICT_DOUBLE.length + BLOCK.length);
  return s;
}

let changed = 0;
for (const sub of ["client/src", "server", "shared", "packages"]) {
  for (const file of walk(path.join(root, sub))) {
    let s = fs.readFileSync(file, "utf8");
    const next = stripOnce(s);
    if (next !== s) {
      fs.writeFileSync(file, next, "utf8");
      changed++;
    }
  }
}

console.log(`Removed vendor header from ${changed} files.`);
