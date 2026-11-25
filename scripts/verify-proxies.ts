/**
 * Standalone proxy check for authorized testing only.
 *
 *   npx tsx scripts/verify-proxies.ts --dry-run          list configured endpoints (no network, no credentials printed)
 *   npx tsx scripts/verify-proxies.ts --all              verify every configured proxy's public IP
 *   npx tsx scripts/verify-proxies.ts --proxy 3          verify one proxy
 *   npx tsx scripts/verify-proxies.ts --rotate           round-robin, off unless PROXY_ROTATION_ENABLED=true
 *
 * --rotate in production also needs --allow-production. This script imports no provider, registry or Airbnb code,
 * opens no Airbnb page, and prints only proxy ids/host:port and public IPs — never credentials.
 */
import "../server/load-env";
import net from "net";
import { chromium, type Browser } from "playwright-core";
import { chromePath } from "../server/integrations/browser/chrome";
import {
  createRotator, getProxy, listProxies, playwrightProxy, proxyLabel, redact, rotationEnabled, type ProxyConfig,
} from "../server/integrations/browser/proxy";

const IP_CHECK_URL = process.env.PROXY_IP_CHECK_URL || "https://api.ipify.org?format=json";
const TIMEOUT_MS = 30_000;

interface Args {
  mode: "all" | "one" | "rotate";
  id?: string;
  count: number;
  dryRun: boolean;
  allowProduction: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { mode: "all", count: 10, dryRun: false, allowProduction: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") args.dryRun = true;
    else if (a === "--allow-production") args.allowProduction = true;
    else if (a === "--all") args.mode = "all";
    else if (a === "--rotate") args.mode = "rotate";
    else if (a === "--proxy") {
      const value = argv[++i];
      if (!value) throw new Error("--proxy needs an id (1..10)");
      args.mode = "one";
      args.id = value;
    } else if (a === "--count") {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value < 1 || value > 100) throw new Error("--count must be between 1 and 100");
      args.count = value;
    } else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

/** A fresh unfenced context, so the public IP check never uses a provider's host fence. */
async function publicIp(browser: Browser, proxy?: ProxyConfig): Promise<string> {
  const context = await browser.newContext(proxy ? { proxy: playwrightProxy(proxy) } : {});
  try {
    const page = await context.newPage();
    const response = await page.goto(IP_CHECK_URL, { waitUntil: "domcontentloaded", timeout: TIMEOUT_MS });
    if (!response?.ok()) throw new Error(`IP check returned HTTP ${response?.status() ?? "no response"}`);
    const body = (await page.locator("body").innerText()).trim();
    let ip: string | undefined;
    try {
      const json = JSON.parse(body) as Record<string, unknown>;
      if (typeof json.ip === "string") ip = json.ip;
    } catch {
      if (/^\d{1,3}(?:\.\d{1,3}){3}$|^[0-9a-f:]+$/i.test(body)) ip = body;
    }
    if (!ip || !net.isIP(ip)) throw new Error("IP check did not return a public IP address");
    return ip;
  } finally {
    await context.close().catch(() => {});
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const proxies = listProxies();

  if (args.mode === "all" && proxies.length !== 10) throw new Error("Configure all 10 Webshare proxies in .env before using --all");
  if (args.dryRun) {
    for (const proxy of proxies) console.log(`${proxyLabel(proxy)} [dry run]`);
    return;
  }

  const selected: ProxyConfig[] = [];
  if (args.mode === "one") selected.push(getProxy(args.id!));
  else if (args.mode === "rotate") {
    if (!rotationEnabled()) throw new Error("Rotation is off: set PROXY_ROTATION_ENABLED=true for authorized testing");
    if (process.env.NODE_ENV === "production" && !args.allowProduction) throw new Error("Rotation in production needs --allow-production");
    const next = createRotator(proxies.map((p) => p.id));
    for (let i = 0; i < args.count; i++) selected.push(next());
  } else selected.push(...proxies);

  const executablePath = chromePath();
  if (!executablePath) throw new Error("No Chrome/Chromium found (set BROWSER_EXECUTABLE_PATH)");
  const browser = await chromium.launch({ executablePath, headless: process.env.BROWSER_HEADLESS !== "false" });
  let failures = 0;
  try {
    try {
      console.log(`direct -> ${await publicIp(browser)}`);
    } catch (e) {
      failures++;
      console.log(`direct -> FAILED: ${redact(e)}`);
    }
    for (const proxy of selected) {
      try {
        console.log(`proxy ${proxyLabel(proxy)} -> ${await publicIp(browser, proxy)}`);
      } catch (e) {
        failures++;
        console.log(`proxy ${proxyLabel(proxy)} -> FAILED: ${redact(e)}`);
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }
  if (failures) throw new Error(`${failures} proxy check(s) failed`);
}

main().catch((e) => {
  console.error(`proxy check failed: ${redact(e)}`);
  process.exitCode = 1;
});
