/**
 * AGT-06: the agent test sandbox.
 *
 *   Chat       the user talks to the agent in the browser (text): the agent's real prompt, first words and tools
 *              (agent.ts), tools mocked. No call is placed and no credits are used.
 *   Scenarios  a built-in set (shared/agent-scenarios.ts: sales calls, or clinic and appointments — chosen per agent,
 *              automatically from the industry and the agent's words unless the user picked one) and the account's own.
 *              A run: an AI plays the customer (persona,
 *              first words) against the agent for up to 8 turns; then the tool check is decided from what the agent
 *              did, and an AI evaluator judges each expectation against the transcript and the agent's playbook
 *              (AGT-02) → pass / fail with a reason per check.
 *   Regression with "run after each change" on (the default once the sandbox was opened), every scenario runs
 *              again 60 s after the agent is changed. Runs are tagged with the version number of the configuration they
 *              tested; Version history shows them on each version and on the current one.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOpenAIBaseUrl } from "../modules/chat/chat-text";
import { compilePlaybook, isEmptyPlaybook, normalizePlaybook } from "@shared/playbook";
import {
  BUILT_IN_SCENARIOS, defaultScenarioSet, isScenarioSet, normalizeScenario, SCENARIO_SET_IDS, SCENARIO_SETS, ScenarioInputError, toolCheck, verdictOf,
  type CheckResult, type Scenario, type ScenarioSetId,
} from "@shared/agent-scenarios";
import { buildSandboxAgent, loadAgent, mockResult, SandboxError, type SandboxAgent } from "./agent";

import { openAiKey } from "../services/platform-keys";
export { SandboxError };

const MODEL = () => process.env.SANDBOX_AGENT_MODEL || "gpt-4o-mini";
const CUSTOMER_MODEL = () => process.env.SANDBOX_CUSTOMER_MODEL || "gpt-4o-mini";
const EVAL_MODEL = () => process.env.SANDBOX_EVAL_MODEL || "gpt-4o-mini";
const MAX_TOOL_ROUNDS = 4;
const MAX_TURNS = 8;
const REGRESSION_DELAY_MS = () => Number(process.env.SANDBOX_REGRESSION_DELAY_MS) || 60_000;

type Msg = { role: "system" | "user" | "assistant" | "tool"; content: string | null; tool_calls?: any[]; tool_call_id?: string };
export interface ToolUse { name: string; args: Record<string, unknown>; result: unknown; live: boolean }

async function openai(body: Record<string, unknown>, timeoutMs = 45_000) {
  const key = openAiKey();
  if (!key) throw new SandboxError(503, "The sandbox needs OPENAI_API_KEY");
  const res = await fetch(`${getOpenAIBaseUrl()}/v1/chat/completions`, {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new SandboxError(502, `The AI model did not answer (${res.status})`);
  return (await res.json())?.choices?.[0]?.message ?? {};
}

const CHANNEL_NOTE = "\n\n(Test conversation in text: answer exactly as you would on the phone, in short spoken sentences.)";

/** One agent turn: answers the conversation so far, calling (mocked) tools as it would on a call. */
export async function agentTurn(agent: SandboxAgent, history: Array<{ role: "user" | "assistant"; text: string }>): Promise<{ reply: string; tools: ToolUse[]; ended: boolean }> {
  const messages: Msg[] = [{ role: "system", content: agent.systemPrompt + CHANNEL_NOTE }, ...history.map((h) => ({ role: h.role, content: h.text }) as Msg)];
  const tools = agent.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  const used: ToolUse[] = [];
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const m = await openai({ model: MODEL(), temperature: 0.4, messages, ...(tools.length && round < MAX_TOOL_ROUNDS ? { tools } : {}) });
    const calls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
    if (!calls.length) return { reply: String(m.content ?? "").trim(), tools: used, ended: used.some((u) => u.name === "end_call") };
    messages.push({ role: "assistant", content: m.content ?? null, tool_calls: calls });
    for (const call of calls) {
      let args: Record<string, unknown> = {};
      try { args = JSON.parse(call.function?.arguments || "{}"); } catch { /* the model sent bad JSON: treat as no arguments */ }
      const name = String(call.function?.name ?? "");
      const run = agent.live.get(name);
      let result: unknown;
      if (run) {
        try { result = await run(args); } catch (e: any) { result = { success: false, error: e?.message ?? "Lookup failed" }; }
      } else {
        result = mockResult(name, args);
      }
      used.push({ name, args, result, live: !!run });
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result).slice(0, 4000) });
    }
  }
  return { reply: "", tools: used, ended: used.some((u) => u.name === "end_call") };
}

// ── The page ─────────────────────────────────────────────────────────────────────────

async function customScenarios(userId: string): Promise<Scenario[]> {
  const { rows } = await utcQuery(pool, `SELECT * FROM agent_test_scenarios WHERE user_id = $1 ORDER BY created_at`, [userId]);
  return rows.map((r) => ({
    key: `custom:${r.id}`, name: r.name, description: "Your scenario", persona: r.persona, opening: r.opening,
    expectations: r.expectations ?? [], expectedTools: r.expected_tools ?? [], builtIn: false,
  }));
}

/** The built-in set this agent is tested with: the one chosen for it, else from the industry and its own words. */
async function scenarioSetOf(userId: string, agentId: string): Promise<{ id: ScenarioSetId; auto: boolean }> {
  const { rows } = await utcQuery(pool,
    `SELECT s.scenario_set, w.industry, concat_ws(' ', a.name, a.system_prompt, a.first_message) AS words
     FROM agents a LEFT JOIN agent_test_settings s ON s.agent_id = a.id LEFT JOIN workspaces w ON w.user_id = a.user_id
     WHERE a.id = $1 AND a.user_id = $2`, [agentId, userId]);
  if (!rows[0]) throw new SandboxError(404, "Agent not found");
  if (isScenarioSet(rows[0].scenario_set)) return { id: rows[0].scenario_set, auto: false };
  return { id: defaultScenarioSet(rows[0].industry, rows[0].words), auto: true };
}

/** The scenarios an agent is tested with (its built-in set + the account's own); without an agent, the sales set. */
export async function scenariosFor(userId: string, agentId?: string) {
  const builtIn: readonly Scenario[] = agentId ? SCENARIO_SETS[(await scenarioSetOf(userId, agentId)).id].scenarios : BUILT_IN_SCENARIOS;
  return [...builtIn, ...(await customScenarios(userId))];
}

/**
 * The version number of the agent as it is now. A version (agent_versions) is the snapshot taken *before* an edit,
 * so the live configuration is the one the next edit will snapshot: the highest number + 1.
 */
async function currentVersion(agentId: string): Promise<number> {
  const { rows } = await utcQuery(pool, `SELECT coalesce(max(version_number), 0) + 1 AS v FROM agent_versions WHERE agent_id = $1`, [agentId]);
  return Number(rows[0].v);
}

/** The sandbox page: the agent as calls run it, its scenarios with their latest result, the regression setting. */
export async function sandbox(userId: string, agentId: string) {
  const agent = await buildSandboxAgent(userId, agentId);
  // Opening the sandbox turns regression on for this agent (it can be switched off).
  await utcQuery(pool, `INSERT INTO agent_test_settings (agent_id, user_id) VALUES ($1, $2) ON CONFLICT (agent_id) DO NOTHING`, [agentId, userId]);
  const { rows: s } = await utcQuery(pool, `SELECT auto_run FROM agent_test_settings WHERE agent_id = $1`, [agentId]);
  const { rows: latest } = await utcQuery(pool,
    `SELECT DISTINCT ON (scenario_key) id, scenario_key, status, summary, checks, agent_version, created_at, finished_at
     FROM agent_test_runs WHERE agent_id = $1 AND user_id = $2 ORDER BY scenario_key, created_at DESC`, [agentId, userId]);
  const scenarios = await scenariosFor(userId, agentId);
  const set = await scenarioSetOf(userId, agentId);
  return {
    agent: { id: agent.id, name: agent.name, engine: agent.engine, firstMessage: agent.firstMessage, systemPrompt: agent.systemPrompt, tools: agent.tools.map((t) => t.name), notes: agent.notes },
    version: await currentVersion(agentId),
    autoRun: s[0]?.auto_run !== false,
    scenarioSet: { id: set.id, auto: set.auto, label: SCENARIO_SETS[set.id].label },
    scenarioSets: SCENARIO_SET_IDS.map((id) => ({ id, label: SCENARIO_SETS[id].label })),
    scenarios: scenarios.map((sc) => ({ ...sc, latest: latest.find((l) => l.scenario_key === sc.key) ?? null })),
  };
}

export async function chat(userId: string, agentId: string, raw: unknown) {
  const history = (Array.isArray((raw as any)?.history) ? (raw as any).history : [])
    .filter((h: any) => (h?.role === "user" || h?.role === "assistant") && typeof h?.text === "string")
    .slice(-40).map((h: any) => ({ role: h.role, text: String(h.text).slice(0, 4000) }));
  if (!history.length || history[history.length - 1].role !== "user") throw new SandboxError(400, "Send the conversation, ending with your message");
  return agentTurn(await buildSandboxAgent(userId, agentId), history);
}

/**
 * The agent's test settings: { autoRun?: boolean, scenarioSet?: "sales" | "clinic" | null } (null = choose automatically).
 * Only the fields sent change.
 */
export async function updateSettings(userId: string, agentId: string, raw: unknown) {
  await loadAgent(userId, agentId);
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (r.autoRun !== undefined && typeof r.autoRun !== "boolean") throw new SandboxError(400, "autoRun is true or false");
  if (r.scenarioSet !== undefined && r.scenarioSet !== null && !isScenarioSet(r.scenarioSet)) {
    throw new SandboxError(400, `scenarioSet: ${SCENARIO_SET_IDS.join(", ")} or null (automatic)`);
  }
  await utcQuery(pool, `INSERT INTO agent_test_settings (agent_id, user_id) VALUES ($1, $2) ON CONFLICT (agent_id) DO NOTHING`, [agentId, userId]);
  await utcQuery(pool,
    `UPDATE agent_test_settings SET
       auto_run = CASE WHEN $3::boolean IS NULL THEN auto_run ELSE $3::boolean END,
       scenario_set = CASE WHEN $4::boolean THEN $5 ELSE scenario_set END,
       updated_at = now()
     WHERE agent_id = $1 AND user_id = $2`,
    [agentId, userId, typeof r.autoRun === "boolean" ? r.autoRun : null, r.scenarioSet !== undefined, r.scenarioSet ?? null]);
  const { rows } = await utcQuery(pool, `SELECT auto_run FROM agent_test_settings WHERE agent_id = $1`, [agentId]);
  const set = await scenarioSetOf(userId, agentId);
  return { autoRun: rows[0].auto_run !== false, scenarioSet: { id: set.id, auto: set.auto, label: SCENARIO_SETS[set.id].label } };
}

export async function addScenario(userId: string, raw: unknown) {
  let s;
  try { s = normalizeScenario(raw); } catch (e) { if (e instanceof ScenarioInputError) throw new SandboxError(400, e.message); throw e; }
  const { rows } = await utcQuery(pool,
    `INSERT INTO agent_test_scenarios (user_id, name, persona, opening, expectations, expected_tools) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, s.name, s.persona, s.opening, s.expectations, s.expectedTools]);
  return { key: `custom:${rows[0].id}` };
}

export async function deleteScenario(userId: string, id: string) {
  const { rowCount } = await utcQuery(pool, `DELETE FROM agent_test_scenarios WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rowCount) throw new SandboxError(404, "Scenario not found");
  return { deleted: true };
}

// ── Runs ─────────────────────────────────────────────────────────────────────────────

/** The simulated customer's next line, or null when they hang up. */
async function customerTurn(s: Scenario, history: Array<{ role: "user" | "assistant"; text: string }>): Promise<string | null> {
  const m = await openai({
    model: CUSTOMER_MODEL(), temperature: 0.7, max_tokens: 150,
    messages: [
      { role: "system", content: `You play a person receiving a phone call from a company's AI assistant, to test it. Stay in character. ${s.persona}\nSpeak in one to three short sentences. When the conversation is clearly over (you said goodbye, or the call is ending), answer exactly [HANGS UP].` },
      // From the customer's side the agent is the "user".
      ...history.map((h) => ({ role: h.role === "assistant" ? "user" : "assistant", content: h.text })),
    ],
  });
  const text = String(m.content ?? "").trim();
  return !text || /\[HANGS UP\]/i.test(text) ? null : text;
}

async function evaluate(s: Scenario, criteria: string[], transcript: Array<{ role: string; text: string }>, tools: ToolUse[], playbook: string | null): Promise<{ checks: CheckResult[]; summary: string }> {
  const m = await openai({
    model: EVAL_MODEL(), temperature: 0, max_tokens: 900, response_format: { type: "json_object" },
    messages: [
      {
        role: "system", content: "You evaluate a test conversation between a company's AI phone agent and a simulated customer. For each expectation decide pass or fail with a one-sentence reason quoting what the agent did. Judge only the agent. Be strict but fair: an expectation the situation never called for passes. Answer JSON: {\"checks\":[{\"check\":\"<expectation>\",\"pass\":true|false,\"reason\":\"...\"}],\"summary\":\"<one sentence>\"}.",
      },
      {
        role: "user", content: JSON.stringify({
          scenario: s.name, customer: s.persona, expectations: criteria,
          playbook: playbook ?? "(none: judge by general good practice)",
          toolsUsedByAgent: tools.map((t) => ({ tool: t.name, args: t.args })),
          transcript: transcript.map((t) => `${t.role === "assistant" ? "Agent" : "Customer"}: ${t.text}`).join("\n"),
        }),
      },
    ],
  }, 60_000);
  let parsed: any = {};
  try { parsed = JSON.parse(String(m.content ?? "{}")); } catch { /* handled below */ }
  const got: any[] = Array.isArray(parsed.checks) ? parsed.checks : [];
  // Every expectation gets a verdict; one the evaluator skipped fails rather than passing silently.
  const checks = criteria.map((c, i) => {
    const g = got.find((x) => String(x?.check ?? "").trim() === c) ?? got[i];
    return g ? { check: c, pass: g.pass === true, reason: String(g.reason ?? "").slice(0, 500) || (g.pass ? "Met." : "Not met.") } : { check: c, pass: false, reason: "The evaluator gave no verdict." };
  });
  return { checks, summary: String(parsed.summary ?? "").slice(0, 500) };
}

async function playbookText(userId: string, agentId: string): Promise<string | null> {
  const { rows } = await utcQuery(pool, `SELECT playbook FROM ai_employees WHERE user_id = $1 AND agent_id = $2`, [userId, agentId]);
  try {
    const p = rows[0]?.playbook ? normalizePlaybook(rows[0].playbook) : null;
    return p && !isEmptyPlaybook(p) ? compilePlaybook(p) : null;
  } catch {
    return null;
  }
}

/**
 * A scenario played against an agent (a simulated customer, then the judge), without recording it. Used by runScenario
 * and by the industry packs' tests (AGT-08), whose employees may not have a phone agent.
 */
export async function simulate(a: SandboxAgent, s: Scenario, playbook: string | null, transcript: Array<{ role: "user" | "assistant"; text: string }> = [], used: ToolUse[] = []) {
  if (a.firstMessage) transcript.push({ role: "assistant", text: a.firstMessage });
  let customer: string | null = s.opening ?? (await customerTurn(s, transcript));
  for (let turn = 0; turn < MAX_TURNS && customer; turn++) {
    transcript.push({ role: "user", text: customer });
    const r = await agentTurn(a, transcript);
    used.push(...r.tools);
    if (r.reply) transcript.push({ role: "assistant", text: r.reply });
    if (r.ended || r.tools.some((t) => t.name === "transfer_call" || t.name.startsWith("transfer_"))) break;
    customer = await customerTurn(s, transcript);
  }
  const tc = toolCheck(s, a.tools.map((t) => t.name), used.map((u) => u.name));
  const criteria = [...s.expectations, ...(tc.toJudge ? [tc.toJudge] : [])];
  const ev = await evaluate(s, criteria, transcript, used, playbook);
  const checks = [...(tc.result ? [tc.result] : []), ...ev.checks];
  return { status: verdictOf(checks), checks, summary: ev.summary, transcript, toolCalls: used.map((u) => ({ name: u.name, args: u.args })) };
}

/** Runs one scenario to the end and records it. */
export async function runScenario(userId: string, agentId: string, s: Scenario, trigger: "manual" | "change", agent?: SandboxAgent): Promise<string> {
  const version = await currentVersion(agentId);
  const { rows } = await utcQuery(pool,
    `INSERT INTO agent_test_runs (user_id, agent_id, agent_version, scenario_key, scenario_name, trigger) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, agentId, version, s.key, s.name, trigger]);
  const runId = rows[0].id as string;
  const transcript: Array<{ role: "user" | "assistant"; text: string }> = [];
  const used: ToolUse[] = [];
  try {
    const a = agent ?? (await buildSandboxAgent(userId, agentId));
    const r = await simulate(a, s, await playbookText(userId, agentId), transcript, used);
    await utcQuery(pool,
      `UPDATE agent_test_runs SET status = $2, checks = $3::jsonb, summary = $4, transcript = $5::jsonb, tool_calls = $6::jsonb, finished_at = now() WHERE id = $1`,
      [runId, r.status, JSON.stringify(r.checks), r.summary, JSON.stringify(r.transcript), JSON.stringify(r.toolCalls)]);
  } catch (e: any) {
    await utcQuery(pool,
      `UPDATE agent_test_runs SET status = 'error', error = $2, transcript = $3::jsonb, tool_calls = $4::jsonb, finished_at = now() WHERE id = $1`,
      [runId, String(e?.message ?? e).slice(0, 500), JSON.stringify(transcript), JSON.stringify(used.map((u) => ({ name: u.name, args: u.args })))]);
  }
  return runId;
}

const running = new Set<string>();

/** Runs these scenarios (all when none given) one after another in the background; returns at once. */
export async function startRuns(userId: string, agentId: string, keys: string[] | null, trigger: "manual" | "change") {
  await loadAgent(userId, agentId);
  const all = await scenariosFor(userId, agentId);
  const chosen = keys?.length ? all.filter((s) => keys.includes(s.key)) : all;
  if (!chosen.length) throw new SandboxError(400, "Choose a scenario");
  if (running.has(agentId)) throw new SandboxError(409, "Scenarios are already running for this agent");
  const agent = await buildSandboxAgent(userId, agentId);
  running.add(agentId);
  void (async () => {
    try {
      for (const s of chosen) await runScenario(userId, agentId, s, trigger, agent);
    } finally {
      running.delete(agentId);
    }
  })();
  return { started: chosen.length };
}

export async function runs(userId: string, agentId: string) {
  await loadAgent(userId, agentId);
  const { rows } = await utcQuery(pool,
    `SELECT id, agent_version, scenario_key, scenario_name, trigger, status, checks, summary, transcript, tool_calls, error, created_at, finished_at
     FROM agent_test_runs WHERE agent_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 60`, [agentId, userId]);
  return { running: running.has(agentId), runs: rows };
}

/** Per agent version: scenarios passed / run (the latest run of each scenario on that configuration). */
export async function versionResults(userId: string, agentId: string) {
  await loadAgent(userId, agentId);
  const { rows } = await utcQuery(pool,
    `SELECT agent_version, count(*)::int AS total, count(*) FILTER (WHERE status = 'passed')::int AS passed, max(finished_at) AS at
     FROM (SELECT DISTINCT ON (agent_version, scenario_key) agent_version, status, finished_at FROM agent_test_runs
           WHERE agent_id = $1 AND user_id = $2 AND status IN ('passed', 'failed', 'error') ORDER BY agent_version, scenario_key, created_at DESC) x
     GROUP BY agent_version`, [agentId, userId]);
  return rows.map((r) => ({ version: r.agent_version as number | null, total: r.total as number, passed: r.passed as number, at: r.at }));
}

// ── Regression after a change ────────────────────────────────────────────────────────

const pending = new Map<string, NodeJS.Timeout>();

/** Called after an agent is saved: with regression on, every scenario runs again once the edits settle. */
export async function afterAgentChange(userId: string, agentId: string) {
  const { rows } = await utcQuery(pool, `SELECT auto_run FROM agent_test_settings WHERE agent_id = $1 AND user_id = $2`, [agentId, userId]);
  if (!rows[0]?.auto_run) return;
  clearTimeout(pending.get(agentId));
  const t = setTimeout(() => {
    pending.delete(agentId);
    startRuns(userId, agentId, null, "change").catch((e) => {
      if (!(e instanceof SandboxError && e.status === 409)) console.error("[Agent sandbox] regression:", e?.message ?? e);
    });
  }, REGRESSION_DELAY_MS());
  t.unref?.();
  pending.set(agentId, t);
}
