/**
 * Startup check for the optional plugins that core code loads at runtime.
 *
 * Core code imports these by path (team-management-adapter.ts, the in-call
 * send_whatsapp / email tools in both audio bridges, agent-routes). Without
 * this check a missing plugin only showed up later as a silent no-op or a
 * failed tool call in the middle of a phone call.
 *
 * Default: log a clear error per missing plugin and keep running.
 * REQUIRED_PLUGINS=team-management,messaging: refuse to start if any listed
 * plugin is missing or not built.
 */
import fs from "fs";
import path from "path";

type PluginSpec = {
  name: string;
  /** Files/folders (relative to the plugin folder) that must exist; ".ts" also accepts the built ".js". */
  requires: string[];
  /** What stops working without it, for the log message. */
  features: string[];
};

const PLUGINS: PluginSpec[] = [
  {
    name: "team-management",
    requires: ["services"],
    features: [
      "team member logins (/team/login, /admin/team/login)",
      "inviting team members and role-based permissions",
    ],
  },
  {
    name: "messaging",
    requires: [
      "index.ts",
      "services/meta-whatsapp.service.ts",
      "services/whatsway.service.ts",
      "services/whatsapp-conversation.service.ts",
      "services/email-template.service.ts",
    ],
    features: [
      "in-call send_whatsapp tool (Meta WhatsApp / WhatsWay)",
      "WhatsApp conversations and the Conversations page",
      "in-call email template tool",
    ],
  },
];

export type PluginStatus = { name: string; installed: boolean; built: boolean; missing: string[]; features: string[] };

function pluginsRoot(): string {
  return path.resolve(process.cwd(), "plugins");
}

export function checkPlugin(spec: PluginSpec, production = process.env.NODE_ENV === "production"): PluginStatus {
  const dir = path.join(pluginsRoot(), spec.name);
  const missing: string[] = [];
  let built = true;
  for (const rel of spec.requires) {
    const full = path.join(dir, rel);
    if (rel.endsWith(".ts")) {
      const js = full.replace(/\.ts$/, ".js");
      const hasTs = fs.existsSync(full);
      const hasJs = fs.existsSync(js);
      if (!hasTs && !hasJs) missing.push(rel);
      else if (production && !hasJs) built = false;
    } else if (!fs.existsSync(full)) {
      missing.push(rel);
    }
  }
  return { name: spec.name, installed: missing.length === 0, built, missing, features: spec.features };
}

export function checkPlugins(): PluginStatus[] {
  const required = (process.env.REQUIRED_PLUGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const statuses = PLUGINS.map((spec) => checkPlugin(spec));
  const fatal: string[] = [];

  for (const st of statuses) {
    if (st.installed && st.built) {
      console.log(`✅ [Plugins] ${st.name}: installed`);
      continue;
    }
    const problem = !st.installed
      ? `NOT INSTALLED — plugins/${st.name}/ is missing ${st.missing.join(", ")}`
      : `NOT BUILT — plugins/${st.name}/ has TypeScript only; run "npm run build:plugins"`;
    console.error(
      [
        "",
        `❌ [Plugins] ${st.name}: ${problem}`,
        `   These features will not work until it is fixed:`,
        ...st.features.map((f) => `     - ${f}`),
        `   See INSTALLATION.md → "Optional plugins".`,
        "",
      ].join("\n"),
    );
    if (required.includes(st.name)) fatal.push(st.name);
  }

  if (fatal.length) {
    throw new Error(
      `Required plugin(s) missing or not built: ${fatal.join(", ")} (REQUIRED_PLUGINS=${process.env.REQUIRED_PLUGINS})`,
    );
  }
  return statuses;
}
