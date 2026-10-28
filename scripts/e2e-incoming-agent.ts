/**
 * E2E: login → POST /api/agents (incoming, Twilio + ElevenLabs).
 * Run from repo root: npx tsx scripts/e2e-incoming-agent.ts
 * Requires: server up, DATABASE_URL, ADMIN_EMAIL / ADMIN_PASSWORD in .env, ELEVENLABS_API_KEY or pool/settings key.
 */
import { config } from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
config({ path: path.join(root, ".env") });

const base = (process.env.APP_URL || process.env.BASE_URL || "http://127.0.0.1:5001").replace(/\/$/, "");
const email = process.env.ADMIN_EMAIL?.trim() || "admin@paicall.com";
const password = process.env.ADMIN_PASSWORD || "";

async function main() {
  if (!password) {
    console.error("ADMIN_PASSWORD missing in .env");
    process.exit(1);
  }

  const loginRes = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const loginJson = (await loginRes.json()) as { token?: string; error?: string };
  if (!loginRes.ok || !loginJson.token) {
    console.error("LOGIN_FAIL", loginRes.status, loginJson);
    process.exit(1);
  }

  const name = `E2E Incoming ${Date.now()}`;
  const body = {
    type: "incoming" as const,
    name,
    systemPrompt: "You are a short automated test agent. Greet once and offer help.",
    elevenLabsVoiceId: "21m00Tcm4TlvDq8ikWAM",
    firstMessage: "Hello — automated agent creation test.",
    language: "en",
    telephonyProvider: "twilio",
    llmModel: "GPT-4o Mini (OpenAI)",
    temperature: 0.5,
    voiceTone: "professional",
    personality: "helpful",
  };

  const agentRes = await fetch(`${base}/api/agents`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${loginJson.token}`,
    },
    body: JSON.stringify(body),
  });

  const agentJson = (await agentRes.json()) as Record<string, unknown>;
  if (!agentRes.ok) {
    console.error("CREATE_AGENT_FAIL", agentRes.status, agentJson);
    process.exit(1);
  }

  console.log("CREATE_AGENT_OK", {
    id: agentJson.id,
    name: agentJson.name,
    elevenLabsAgentId: agentJson.elevenLabsAgentId,
  });
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
