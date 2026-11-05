/**
 * AGT-03: what each AI agent may do on its own — the permissions matrix on top of the approval rules (PLT-07).
 *
 *   Agents      voice agents (agents), incoming agents and chatbots — every agent the approvals engine knows.
 *   Matrix      per agent and action: Off (forbidden) · Needs approval · Autonomous, or the account default; limits:
 *               max times a day on its own, and (actions with an amount) auto-approve below an amount.
 *   Enforcement gateAgentAction() — called by every engine before a tool runs (voice: both OpenAI bridges and the
 *               appointment tool; ElevenLabs tool webhooks; the voice widget; chat tools). Rules are read on every
 *               call, so a change applies to the next action at once. Blocked actions are written to the audit log.
 *   Versions    a matrix change of a voice agent is saved as a new agent version (snapshot.permissions); rolling back
 *               restores it. Export / import carry it too.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getWorkspaceSettings } from "../services/workspace";
import { listActions, getAction } from "../approvals/catalog";
import { ApprovalError, audit, checkAction, guard, savePolicy } from "../approvals/service";
import { MODES, type Mode } from "../approvals/policy";

/** The actions shown in an agent's matrix (the AI's own actions; MCP tools are rules for API / assistant use). */
export const MATRIX_ACTIONS = new Set([
  "agent.book_appointment", "agent.create_lead", "agent.lookup_booking", "agent.report_issue", "agent.handover",
  "agent.send_email", "agent.send_whatsapp", "agent.transfer_call", "agent.submit_form", "agent.call_webhook",
  "expense.approve", "maintenance.book_supplier",
]);

export type AgentKind = "voice_agent" | "incoming_agent" | "chatbot";

export async function listAllAgents(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT id, name, 'voice_agent' AS kind FROM agents WHERE user_id = $1
     UNION ALL SELECT id, name, 'incoming_agent' FROM incoming_agents WHERE user_id = $1
     UNION ALL SELECT id, name, 'chatbot' FROM chat_chatbots WHERE user_id = $1
     ORDER BY 2`, [userId]);
  return rows.map((r) => ({ id: r.id as string, name: r.name as string, kind: r.kind as AgentKind }));
}

async function agentOf(userId: string, agentId: string) {
  const a = (await listAllAgents(userId)).find((x) => x.id === agentId);
  if (!a) throw new ApprovalError(404, "Agent not found");
  return a;
}

export interface MatrixRow {
  actionKey: string;
  label: string;
  description: string;
  category: string;
  risk: string;
  hasAmount: boolean;
  /** This agent's own rule (null = the account rule or the default applies). */
  own: { mode: Mode; dailyLimit: number | null; autoApproveBelow: number | null } | null;
  /** What applies now, and where it comes from. */
  effective: { mode: Mode; scope: "agent" | "account" | "default"; dailyLimit: number | null };
}

export async function getMatrix(userId: string, agentId: string): Promise<{ agent: Awaited<ReturnType<typeof agentOf>>; rows: MatrixRow[] }> {
  const agent = await agentOf(userId, agentId);
  const { rows: rules } = await utcQuery(pool,
    `SELECT action_key, agent_id, mode, daily_limit, auto_approve_below FROM approval_policies WHERE user_id = $1 AND (agent_id IS NULL OR agent_id = $2)`,
    [userId, agentId]);
  const out: MatrixRow[] = [];
  for (const a of listActions().filter((x) => MATRIX_ACTIONS.has(x.key))) {
    const own = rules.find((r) => r.action_key === a.key && r.agent_id === agentId);
    const account = rules.find((r) => r.action_key === a.key && r.agent_id == null);
    const rule = own ?? account;
    out.push({
      actionKey: a.key, label: a.label, description: a.description, category: a.category, risk: a.risk, hasAmount: a.hasAmount,
      own: own ? { mode: own.mode, dailyLimit: own.daily_limit ?? null, autoApproveBelow: own.auto_approve_below == null ? null : Number(own.auto_approve_below) } : null,
      effective: { mode: (rule?.mode ?? a.defaultMode) as Mode, scope: own ? "agent" : account ? "account" : "default", dailyLimit: rule?.daily_limit ?? null },
    });
  }
  return { agent, rows: out };
}

export type PermissionEntry = { actionKey: string; mode: Mode; dailyLimit?: number | null; autoApproveBelow?: number | null };

/** The agent's own rules (for versions and export). */
export async function permissionsOf(userId: string, agentId: string): Promise<PermissionEntry[]> {
  const { rows } = await utcQuery(pool,
    `SELECT action_key, mode, daily_limit, auto_approve_below FROM approval_policies WHERE user_id = $1 AND agent_id = $2 ORDER BY action_key`, [userId, agentId]);
  return rows.filter((r) => MATRIX_ACTIONS.has(r.action_key)).map((r) => ({
    actionKey: r.action_key, mode: r.mode, dailyLimit: r.daily_limit ?? null, autoApproveBelow: r.auto_approve_below == null ? null : Number(r.auto_approve_below),
  }));
}

function parseEntries(raw: unknown): PermissionEntry[] {
  if (!Array.isArray(raw) || raw.length > MATRIX_ACTIONS.size) throw new ApprovalError(400, "permissions: a list of { actionKey, mode }");
  const seen = new Set<string>();
  return raw.map((e: any, i) => {
    const key = String(e?.actionKey ?? "");
    if (!MATRIX_ACTIONS.has(key) || !getAction(key)) throw new ApprovalError(400, `Row ${i + 1}: unknown action "${key}"`);
    if (seen.has(key)) throw new ApprovalError(400, `"${key}" is listed twice`);
    seen.add(key);
    if (e.mode !== null && e.mode !== "inherit" && !MODES.includes(e.mode)) throw new ApprovalError(400, `Row ${i + 1}: mode is autonomous, needs_approval, forbidden or inherit`);
    // Same limits savePolicy enforces, checked here so a bad row never leaves the matrix half-saved.
    const dailyLimit = e.dailyLimit == null || e.dailyLimit === "" ? null : Number(e.dailyLimit);
    if (dailyLimit != null && (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 100_000)) throw new ApprovalError(400, `${getAction(key)!.label}: the daily limit is a whole number from 1 to 100000`);
    const autoApproveBelow = e.autoApproveBelow == null || e.autoApproveBelow === "" ? null : Number(e.autoApproveBelow);
    if (autoApproveBelow != null && (!getAction(key)!.hasAmount || !Number.isFinite(autoApproveBelow) || autoApproveBelow <= 0)) {
      throw new ApprovalError(400, `${getAction(key)!.label}: only actions with an amount can auto-approve below an amount`);
    }
    return { actionKey: key, mode: (e.mode ?? "inherit") as Mode, dailyLimit, autoApproveBelow };
  });
}

/**
 * Replaces the agent's own rules with the given rows ("inherit" removes the agent's rule). Validates everything
 * before changing anything; a voice agent gets a new version recording the change.
 */
export async function saveMatrix(userId: string, agentId: string, raw: unknown, editedBy: string, opts: { version?: boolean; note?: string } = {}) {
  const agent = await agentOf(userId, agentId);
  const entries = parseEntries(raw);
  const before = await permissionsOf(userId, agentId);
  // Every row is valid (parseEntries): "inherit" removes the agent's own rule, the others are saved.
  for (const e of entries) {
    if ((e.mode as string) === "inherit") {
      await pool.query(`DELETE FROM approval_policies WHERE user_id = $1 AND agent_id = $2 AND action_key = $3`, [userId, agentId, e.actionKey]);
    } else {
      await savePolicy(userId, { actionKey: e.actionKey, agentId, mode: e.mode, dailyLimit: e.dailyLimit, autoApproveBelow: e.autoApproveBelow });
    }
  }
  const after = await permissionsOf(userId, agentId);
  if (agent.kind === "voice_agent" && opts.version !== false && JSON.stringify(before) !== JSON.stringify(after)) {
    await recordPermissionsVersion(userId, agentId, editedBy, after, opts.note ?? null);
  }
  return getMatrix(userId, agentId);
}

/** A new agent version whose snapshot is the agent now plus its permissions. */
async function recordPermissionsVersion(userId: string, agentId: string, editedBy: string, permissions: PermissionEntry[], note: string | null) {
  const { storage } = await import("../storage");
  const agent = await storage.getAgent(agentId);
  if (!agent || agent.userId !== userId) return;
  const latest = await storage.getLatestAgentVersion(agentId);
  await storage.createAgentVersion({
    agentId, versionNumber: (latest?.versionNumber || 0) + 1,
    snapshot: { ...agentSnapshot(agent), permissions } as any,
    changesSummary: "Permissions changed", changedFields: ["permissions"], editedBy, note,
  });
}

/** The fields an agent version keeps (shared by updates, rollbacks and permission changes). */
export function agentSnapshot(agent: any) {
  return {
    name: agent.name, type: agent.type, voiceTone: agent.voiceTone, personality: agent.personality, systemPrompt: agent.systemPrompt,
    language: agent.language, firstMessage: agent.firstMessage, llmModel: agent.llmModel, temperature: agent.temperature,
    elevenLabsVoiceId: agent.elevenLabsVoiceId, voiceStability: agent.voiceStability, voiceSimilarityBoost: agent.voiceSimilarityBoost,
    voiceSpeed: agent.voiceSpeed, transferPhoneNumber: agent.transferPhoneNumber, transferEnabled: agent.transferEnabled,
    detectLanguageEnabled: agent.detectLanguageEnabled, endConversationEnabled: agent.endConversationEnabled, knowledgeBaseIds: agent.knowledgeBaseIds,
    maxDurationSeconds: agent.maxDurationSeconds, config: agent.config ?? null,
  };
}

/** Restores the permissions a version recorded (rollback). Versions from before AGT-03 have none: rules stay. */
export async function restorePermissions(userId: string, agentId: string, snapshot: { permissions?: PermissionEntry[] } | null, editedBy: string) {
  if (!snapshot || !Array.isArray(snapshot.permissions)) return false;
  const keep = new Set(snapshot.permissions.map((p) => p.actionKey));
  const rows = [
    ...snapshot.permissions,
    ...[...MATRIX_ACTIONS].filter((k) => !keep.has(k)).map((k) => ({ actionKey: k, mode: "inherit" as unknown as Mode })),
  ];
  await saveMatrix(userId, agentId, rows, editedBy, { version: false });
  return true;
}

// ── Export ───────────────────────────────────────────────────────────────────────────

/** Portable agent settings (the create-agent body) — no ids, credentials, numbers or knowledge-base links. */
const PORTABLE = [
  "type", "name", "voiceTone", "personality", "systemPrompt", "config", "elevenLabsVoiceId", "firstMessage", "language", "llmModel", "temperature",
  "transferEnabled", "transferPhoneNumber", "detectLanguageEnabled", "endConversationEnabled", "appointmentBookingEnabled",
  "messagingEmailEnabled", "messagingWhatsappEnabled", "messagingEmailTemplate", "messagingWhatsappTemplate", "messagingWhatsappVariables",
  "expressiveMode", "voiceStability", "voiceSimilarityBoost", "voiceSpeed", "turnTimeout", "telephonyProvider", "openaiVoice", "maxDurationSeconds",
  // Flow agents need their flow; importing into another account reports that the flow wasn't found.
  "flowId",
] as const;

export async function exportAgent(userId: string, agentId: string) {
  const { storage } = await import("../storage");
  const agent: any = await storage.getAgent(agentId);
  if (!agent || agent.userId !== userId) throw new ApprovalError(404, "Agent not found");
  const settings: Record<string, unknown> = {};
  for (const k of PORTABLE) if (agent[k] !== undefined && agent[k] !== null) settings[k] = agent[k];
  return { format: "paicall-agent", version: 1, exportedAt: new Date().toISOString(), agent: settings, permissions: await permissionsOf(userId, agentId) };
}

/** Checks an export file before the client creates the agent from it; returns the parts to use. */
export function readExport(raw: unknown) {
  const b = raw as any;
  if (!b || b.format !== "paicall-agent" || b.version !== 1 || typeof b.agent !== "object" || !b.agent) throw new ApprovalError(400, "This is not an agent export file");
  const agent: Record<string, unknown> = {};
  for (const k of PORTABLE) if (b.agent[k] !== undefined) agent[k] = b.agent[k];
  if (typeof agent.name !== "string" || !agent.name.trim()) throw new ApprovalError(400, "The export has no agent name");
  return { agent, permissions: parseEntries(b.permissions ?? []) };
}

// ── Enforcement ──────────────────────────────────────────────────────────────────────

export type GateResult =
  | { allowed: true }
  | { allowed: false; outcome: "forbidden" | "limit" | "approval"; message: string; requestId?: string };

async function usedToday(userId: string, agentId: string, actionKey: string) {
  const tz = (await getWorkspaceSettings(userId)).timezone || "UTC";
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM audit_log WHERE user_id = $1 AND action = $2 AND outcome = 'auto_approved' AND data->>'agentId' = $3
       AND created_at >= (date_trunc('day', now() AT TIME ZONE $4) AT TIME ZONE $4)`, [userId, actionKey, agentId, tz]);
  return rows[0].n as number;
}

/**
 * Before an agent acts. Allowed → go ahead (logged). Forbidden or over its daily limit → blocked (logged).
 * Needs approval → an approval request is created (with `payload` for an executor to run it once approved).
 */
export async function gateAgentAction(i: {
  userId: string; agentId: string | null; actionKey: string; title: string; channel: string;
  payload?: Record<string, unknown>; amount?: number | null; entity?: { type: string; id: string } | null;
}): Promise<GateResult> {
  const actor = { type: "ai_agent" as const, id: i.agentId, label: `AI (${i.channel})` };
  if (i.agentId) {
    const ev = await checkAction({ userId: i.userId, actionKey: i.actionKey, agentId: i.agentId, amount: i.amount ?? null });
    const limit = ev.decision === "allow" ? ev.rule?.dailyLimit ?? null : null;
    if (limit != null && (await usedToday(i.userId, i.agentId, i.actionKey)) >= limit) {
      await audit({ userId: i.userId, actor, action: i.actionKey, outcome: "denied", entityType: i.entity?.type, entityId: i.entity?.id,
        data: { title: i.title, reason: `Daily limit of ${limit} reached`, agentId: i.agentId, channel: i.channel } });
      return { allowed: false, outcome: "limit", message: "That can't be done again today; a team member will follow up." };
    }
  }
  const g = await guard({
    userId: i.userId, actionKey: i.actionKey, agentId: i.agentId, actor, title: i.title.slice(0, 300), reason: `Requested by the AI (${i.channel})`,
    amount: i.amount ?? null, payload: i.payload ?? {}, entity: i.entity ?? null,
  });
  if (g.decision === "approved") return { allowed: true };
  if (g.decision === "denied") return { allowed: false, outcome: "forbidden", message: "That isn't something I can do here; a team member will help." };
  return { allowed: false, outcome: "approval", message: "That needs a team member's approval first; they'll confirm it shortly.", requestId: g.request.id };
}
