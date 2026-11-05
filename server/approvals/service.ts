/**
 * PLT-07: approvals & guardrails engine.
 *
 *   checkAction()   what the rules say for an action (pure rules in ./policy.ts)
 *   guard()         check + create an approval request when needed (platform actions)
 *   createRequest() approval request + notifications (dashboard, email link, WhatsApp buttons)
 *   decide()        approve / reject / choose an option (dashboard, email, WhatsApp, API)
 *   executeApproved() runs the stored action exactly once after approval
 *   tick()          every 15 s: resumes approved work, escalates or expires late requests
 *
 * Approvers are the account owner, a team member, or (HHO-12) a property owner, who decides by
 * WhatsApp button from their own number or by the email link. Features that create requests can
 * pass their own approvers and react to rejected / expired requests (registerOutcomeListener).
 *
 * An action that needs approval only runs through executeApproved(), which requires an
 * approved request row (claimed with a conditional UPDATE, so it runs once).
 * Every step is written to the append-only audit_log.
 */
import crypto from "crypto";
import pg from "pg";
import { pool } from "../db";
import type { Approver } from "@shared/schema";
import { getAction, listActions } from "./catalog";
import { evaluatePolicy, MODES, type Evaluation, type Mode, type PolicyRule } from "./policy";
import { notifyApprovers, notifyOwner } from "./notify";
import { getOrCreateWorkspace, getWorkspaceSettings } from "../services/workspace";

export class ApprovalError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export type ActorType = "ai_agent" | "api_key" | "workflow" | "user" | "team_member" | "property_owner" | "system";
export interface Actor { type: ActorType; id?: string | null; label?: string | null }

const ID = /^[0-9a-f-]{36}$/i;
const DEFAULT_ESCALATE_MINUTES = 60;

// `timestamp` columns hold UTC wall time; read them as UTC (same as server/services/conversations.ts).
const utcTypes = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    oid === pg.types.builtins.TIMESTAMP
      ? (v: string) => new Date(`${v.replace(" ", "T")}Z`)
      : pg.types.getTypeParser(oid, format as "text")) as typeof pg.types.getTypeParser,
};
const query = (text: string, values?: unknown[]) => pool.query({ text, values, types: utcTypes });

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

// ── Audit log ────────────────────────────────────────────────────────────────────────

export async function audit(entry: {
  userId: string;
  actor: Actor;
  action: string;
  outcome: string;
  entityType?: string | null;
  entityId?: string | null;
  data?: Record<string, unknown>;
}) {
  await pool.query(
    `INSERT INTO audit_log (user_id, actor_type, actor_id, actor_label, action, outcome, entity_type, entity_id, data)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [entry.userId, entry.actor.type, entry.actor.id ?? null, entry.actor.label ?? null, entry.action, entry.outcome,
      entry.entityType ?? null, entry.entityId ?? null, JSON.stringify(entry.data ?? {})],
  );
}

export async function listAudit(userId: string, opts: { limit?: number; before?: string; action?: string; entityId?: string } = {}) {
  const where = ["user_id = $1"];
  const params: unknown[] = [userId];
  if (opts.action) { params.push(opts.action); where.push(`action = $${params.length}`); }
  if (opts.entityId) { params.push(opts.entityId); where.push(`entity_id = $${params.length}`); }
  if (opts.before) {
    if (Number.isNaN(Date.parse(opts.before))) throw new ApprovalError(400, "Invalid cursor");
    params.push(opts.before); where.push(`created_at < $${params.length}::timestamp`);
  }
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
  params.push(limit);
  const { rows } = await query(
    `SELECT *, to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS cursor_at FROM audit_log
     WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT $${params.length}`,
    params,
  );
  return {
    data: rows.map((r) => ({
      id: r.id, actorType: r.actor_type, actorId: r.actor_id, actorLabel: r.actor_label, action: r.action,
      actionLabel: getAction(r.action)?.label ?? r.action, outcome: r.outcome, entityType: r.entity_type, entityId: r.entity_id,
      data: r.data, createdAt: r.created_at,
    })),
    nextCursor: rows.length === limit ? rows[rows.length - 1].cursor_at : null,
  };
}

// ── Rules ────────────────────────────────────────────────────────────────────────────

function ruleRow(r: any) {
  return {
    id: r.id as string,
    actionKey: r.action_key as string,
    agentId: (r.agent_id as string | null) ?? null,
    mode: r.mode as Mode,
    autoApproveBelow: r.auto_approve_below == null ? null : Number(r.auto_approve_below),
    dailyLimit: (r.daily_limit as number | null) ?? null,
    approvers: (r.approvers ?? []) as Approver[],
    escalateAfterMinutes: r.escalate_after_minutes as number,
  };
}

export async function checkAction(input: { userId: string; actionKey: string; agentId?: string | null; amount?: number | null }) {
  const action = getAction(input.actionKey);
  if (!action) throw new ApprovalError(400, `Unknown action ${input.actionKey}`);
  const { rows } = await pool.query(
    `SELECT * FROM approval_policies WHERE user_id = $1 AND action_key = $2 AND (agent_id IS NULL OR agent_id = $3)`,
    [input.userId, input.actionKey, input.agentId ?? null],
  );
  const rules = rows.map(ruleRow);
  const evaluation = evaluatePolicy({ defaultMode: action.defaultMode, rules: rules as PolicyRule[], agentId: input.agentId, amount: input.amount });
  return { ...evaluation, action, rule: rules.find((r) => r.id === evaluation.policyId) ?? null };
}

export async function listPolicies(userId: string) {
  const { rows } = await pool.query(`SELECT * FROM approval_policies WHERE user_id = $1 ORDER BY action_key, agent_id NULLS FIRST`, [userId]);
  return rows.map(ruleRow);
}

async function assertApprovers(userId: string, approvers: unknown): Promise<Approver[]> {
  if (approvers == null) return [];
  if (!Array.isArray(approvers) || approvers.length > 5) throw new ApprovalError(400, "approvers must be a list of up to 5 people");
  const out: Approver[] = [];
  for (const a of approvers) {
    if (!a || (a.type !== "user" && a.type !== "team_member")) {
      throw new ApprovalError(400, "Each approver must be { type: 'user' } (the owner) or { type: 'team_member', id }");
    }
    if (a.type === "user") {
      // { type: "user" } is the account owner; another user's id is refused.
      if (a.id != null && a.id !== userId) throw new ApprovalError(400, "Only the account owner or a team member can approve");
      out.push({ type: "user", id: userId });
      continue;
    }
    if (typeof a.id !== "string") throw new ApprovalError(400, "A team member approver needs an id");
    if (a.type === "team_member") {
      const { rows } = await pool.query(`SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.id::text = $1 AND t.user_id = $2`, [a.id, userId]);
      if (!rows[0]) throw new ApprovalError(400, "That team member is not part of this account");
    }
    out.push({ type: a.type, id: a.id });
  }
  return out;
}

async function assertAgent(userId: string, agentId: string) {
  const { rows } = await pool.query(
    `SELECT 1 FROM agents WHERE id = $1 AND user_id = $2
     UNION ALL SELECT 1 FROM chat_chatbots WHERE id = $1 AND user_id = $2
     UNION ALL SELECT 1 FROM incoming_agents WHERE id = $1 AND user_id = $2 LIMIT 1`,
    [agentId, userId],
  );
  if (!rows[0]) throw new ApprovalError(400, "Agent not found");
}

export async function savePolicy(userId: string, input: any) {
  const actionKey = String(input?.actionKey ?? "");
  const action = getAction(actionKey);
  if (!action) throw new ApprovalError(400, "Unknown action");
  if (!MODES.includes(input?.mode)) throw new ApprovalError(400, "mode must be autonomous, needs_approval or forbidden");
  const agentId = input?.agentId ? String(input.agentId) : null;
  if (agentId) await assertAgent(userId, agentId);
  let autoApproveBelow: number | null = null;
  if (input?.autoApproveBelow != null && input.autoApproveBelow !== "") {
    autoApproveBelow = Number(input.autoApproveBelow);
    if (!action.hasAmount) throw new ApprovalError(400, "This action has no amount, so it cannot have an auto-approve limit");
    if (!Number.isFinite(autoApproveBelow) || autoApproveBelow <= 0 || autoApproveBelow > 1e12) throw new ApprovalError(400, "autoApproveBelow must be a positive amount");
  }
  // AGT-03: at most N times a day on its own (per agent and action).
  let dailyLimit: number | null = null;
  if (input?.dailyLimit != null && input.dailyLimit !== "") {
    dailyLimit = Number(input.dailyLimit);
    if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 100_000) throw new ApprovalError(400, "dailyLimit must be a whole number from 1 to 100000");
  }
  const approvers = await assertApprovers(userId, input?.approvers);
  const minutes = input?.escalateAfterMinutes == null ? DEFAULT_ESCALATE_MINUTES : Number(input.escalateAfterMinutes);
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 7 * 24 * 60) throw new ApprovalError(400, "escalateAfterMinutes must be between 5 and 10080");

  const { rows } = await pool.query(
    `INSERT INTO approval_policies (user_id, action_key, agent_id, mode, auto_approve_below, approvers, escalate_after_minutes, daily_limit)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (user_id, action_key, coalesce(agent_id, '')) DO UPDATE SET
       mode = EXCLUDED.mode, auto_approve_below = EXCLUDED.auto_approve_below, approvers = EXCLUDED.approvers,
       escalate_after_minutes = EXCLUDED.escalate_after_minutes,
       -- Only changed when sent: older callers (rule dialog, API) that don't know about limits keep them.
       daily_limit = CASE WHEN $9::boolean THEN EXCLUDED.daily_limit ELSE approval_policies.daily_limit END, updated_at = now()
     RETURNING *`,
    [userId, actionKey, agentId, input.mode, autoApproveBelow, JSON.stringify(approvers), minutes, dailyLimit, input?.dailyLimit !== undefined],
  );
  return ruleRow(rows[0]);
}

export async function deletePolicy(userId: string, id: string) {
  if (!ID.test(id)) throw new ApprovalError(404, "Rule not found");
  const { rowCount } = await pool.query(`DELETE FROM approval_policies WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rowCount) throw new ApprovalError(404, "Rule not found");
}

export function catalog() {
  return listActions().sort((a, b) => a.category.localeCompare(b.category) || a.label.localeCompare(b.label));
}

// ── Requests ─────────────────────────────────────────────────────────────────────────

export function requestRow(r: any) {
  return {
    id: r.id, actionKey: r.action_key, actionLabel: getAction(r.action_key)?.label ?? r.action_key, agentId: r.agent_id,
    requestedBy: { type: r.requested_by_type, id: r.requested_by_id },
    title: r.title, reason: r.reason, options: r.options, amount: r.amount == null ? null : Number(r.amount), currency: r.currency,
    entity: r.entity_type ? { type: r.entity_type, id: r.entity_id } : null,
    status: r.status, chosenOption: r.chosen_option,
    decidedBy: r.decided_by_type ? { type: r.decided_by_type, id: r.decided_by_id, name: r.decided_by_name ?? null } : null,
    decidedVia: r.decided_via, decisionNote: r.decision_note, decidedAt: r.decided_at,
    approvers: r.approvers, approverIndex: r.approver_index, expiresAt: r.expires_at,
    result: r.result, error: r.error, executedAt: r.executed_at, createdAt: r.created_at,
  };
}

export interface CreateRequestInput {
  userId: string;
  actionKey: string;
  actor: Actor;
  agentId?: string | null;
  title: string;
  reason?: string | null;
  options?: Array<{ id: string; label: string }>;
  amount?: number | null;
  currency?: string | null;
  payload?: Record<string, unknown>;
  entity?: { type: string; id: string } | null;
  policyId?: string | null;
  /** Instead of a policy's: approvers in escalation order and minutes before moving on. */
  approvers?: Approver[];
  escalateAfterMinutes?: number;
}

export async function createRequest(input: CreateRequestInput) {
  let approvers: Approver[] = [];
  let minutes = DEFAULT_ESCALATE_MINUTES;
  if (input.policyId) {
    const { rows } = await pool.query(`SELECT approvers, escalate_after_minutes FROM approval_policies WHERE id = $1`, [input.policyId]);
    if (rows[0]) { approvers = rows[0].approvers ?? []; minutes = rows[0].escalate_after_minutes; }
  }
  if (input.approvers) approvers = input.approvers.slice(0, 5);
  if (input.escalateAfterMinutes != null) minutes = Math.min(Math.max(Math.round(input.escalateAfterMinutes), 1), 7 * 24 * 60);
  const token = crypto.randomBytes(32).toString("base64url");
  const { rows } = await query(
    `INSERT INTO approval_requests (user_id, action_key, agent_id, requested_by_type, requested_by_id, title, reason, options, amount, currency,
                                    payload, entity_type, entity_id, approvers, escalate_after_minutes, expires_at, token_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, now() + make_interval(mins => $15), $16)
     RETURNING *`,
    [input.userId, input.actionKey, input.agentId ?? null, input.actor.type, input.actor.id ?? null, input.title.slice(0, 300),
      input.reason?.slice(0, 2000) ?? null, JSON.stringify(input.options ?? []), input.amount ?? null, input.currency ?? null,
      JSON.stringify(input.payload ?? {}), input.entity?.type ?? null, input.entity?.id ?? null, JSON.stringify(approvers), minutes, sha256(token)],
  );
  const request = requestRow(rows[0]);
  await audit({
    userId: input.userId, actor: input.actor, action: input.actionKey, outcome: "requested", entityType: "approval_request", entityId: request.id,
    data: { title: request.title, amount: request.amount, currency: request.currency, options: request.options, agentId: request.agentId },
  });
  notifyApprovers(rows[0], token, 0).catch((e) => console.error("[Approvals] notify failed:", e));
  return request;
}

/**
 * For platform actions (expense.approve, decision.request): checks the rules and either
 * allows (logged), denies (logged) or creates an approval request.
 */
export async function guard(input: Omit<CreateRequestInput, "policyId">) {
  const action = getAction(input.actionKey);
  if (!action || action.source !== "platform") throw new ApprovalError(400, "Unknown action");
  if (input.amount != null && (!Number.isFinite(input.amount) || input.amount < 0)) throw new ApprovalError(400, "amount must be a positive number");
  if (input.agentId) await assertAgent(input.userId, input.agentId);
  const currency = input.currency || (await getWorkspaceSettings(input.userId)).currency;
  const evaluation: Evaluation = await checkAction({ userId: input.userId, actionKey: input.actionKey, agentId: input.agentId, amount: input.amount });
  const base = { userId: input.userId, actor: input.actor, action: input.actionKey, entityType: input.entity?.type, entityId: input.entity?.id };
  const data = { title: input.title, amount: input.amount ?? null, currency, reason: evaluation.reason, agentId: input.agentId ?? null };
  if (evaluation.decision === "deny") {
    await audit({ ...base, outcome: "denied", data });
    return { decision: "denied" as const, reason: evaluation.reason };
  }
  if (evaluation.decision === "allow") {
    await audit({ ...base, outcome: "auto_approved", data });
    return { decision: "approved" as const, reason: evaluation.reason, automatic: true };
  }
  const request = await createRequest({ ...input, currency, policyId: evaluation.policyId });
  return { decision: "pending" as const, reason: evaluation.reason, request };
}

const NAME_SQL = `CASE r.decided_by_type
    WHEN 'user' THEN (SELECT coalesce(u.name, u.email) FROM users u WHERE u.id = r.decided_by_id)
    WHEN 'team_member' THEN (SELECT nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), '') FROM team_members tm WHERE tm.id::text = r.decided_by_id)
    WHEN 'property_owner' THEN (SELECT o.name FROM property_owners o WHERE o.id = r.decided_by_id)
  END AS decided_by_name`;

export async function listRequests(userId: string, opts: { status?: string; limit?: number; before?: string } = {}) {
  const where = ["r.user_id = $1"];
  const params: unknown[] = [userId];
  const status = opts.status ?? "pending";
  if (status === "pending") where.push("r.status = 'pending'");
  else if (status === "history") where.push("r.status <> 'pending'");
  else if (status !== "all") { params.push(status); where.push(`r.status = $${params.length}`); }
  if (opts.before) {
    if (Number.isNaN(Date.parse(opts.before))) throw new ApprovalError(400, "Invalid cursor");
    params.push(opts.before); where.push(`r.created_at < $${params.length}::timestamp`);
  }
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 100);
  params.push(limit);
  const { rows } = await query(
    `SELECT r.*, ${NAME_SQL}, to_char(r.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS cursor_at
     FROM approval_requests r WHERE ${where.join(" AND ")} ORDER BY r.created_at DESC LIMIT $${params.length}`,
    params,
  );
  return { data: rows.map(requestRow), nextCursor: rows.length === limit ? rows[rows.length - 1].cursor_at : null };
}

export async function getRequest(userId: string, id: string) {
  if (!ID.test(id)) throw new ApprovalError(404, "Approval request not found");
  const { rows } = await query(`SELECT r.*, ${NAME_SQL} FROM approval_requests r WHERE r.id = $1 AND r.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new ApprovalError(404, "Approval request not found");
  return requestRow(rows[0]);
}

export async function countPending(userId: string) {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM approval_requests WHERE user_id = $1 AND status = 'pending'`, [userId]);
  return rows[0].n as number;
}

export interface DecideInput {
  userId: string;
  requestId: string;
  decision: "approve" | "reject";
  optionId?: string | null;
  note?: string | null;
  actor: { type: "user" | "team_member" | "property_owner"; id: string; label?: string | null };
  via: "dashboard" | "email" | "whatsapp" | "api";
}

export async function decide(input: DecideInput) {
  if (input.decision !== "approve" && input.decision !== "reject") throw new ApprovalError(400, "decision must be approve or reject");
  const current = await getRequest(input.userId, input.requestId);
  if (current.status !== "pending") throw new ApprovalError(409, `This request is already ${current.status}`);
  let option: string | null = null;
  if (input.decision === "approve" && current.options.length) {
    option = typeof input.optionId === "string" ? input.optionId : null;
    if (!option || !current.options.some((o: { id: string }) => o.id === option)) throw new ApprovalError(400, "Choose one of the options");
  }
  const { rows } = await query(
    `UPDATE approval_requests SET status = $3, chosen_option = $4, decided_by_type = $5, decided_by_id = $6, decided_via = $7,
            decision_note = $8, decided_at = now(), updated_at = now()
     WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING *`,
    [input.requestId, input.userId, input.decision === "approve" ? "approved" : "rejected", option, input.actor.type, input.actor.id,
      input.via, input.note?.slice(0, 1000) ?? null],
  );
  if (!rows[0]) throw new ApprovalError(409, "This request was decided a moment ago");
  await audit({
    userId: input.userId, actor: input.actor, action: current.actionKey, outcome: input.decision === "approve" ? "approved" : "rejected",
    entityType: "approval_request", entityId: input.requestId, data: { via: input.via, option, note: input.note ?? null, title: current.title },
  });
  if (input.decision === "approve") setImmediate(() => executeApproved(input.requestId).catch((e) => console.error("[Approvals] execute failed:", e)));
  else notifyOutcome(rows[0], "rejected");
  return getRequest(input.userId, input.requestId);
}

/** Approver of a one-tap link / WhatsApp button: the current approver, or the owner. */
function currentApprover(r: any): Approver {
  const list: Approver[] = r.approvers ?? [];
  return list[r.approver_index] ?? { type: "user", id: r.user_id };
}

export async function findByToken(token: string) {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  const { rows } = await query(`SELECT * FROM approval_requests WHERE token_hash = $1`, [sha256(token)]);
  return rows[0] ?? null;
}

export async function decideByToken(token: string, decision: "approve" | "reject", optionId: string | null, via: "email" | "whatsapp") {
  const r = await findByToken(token);
  if (!r) throw new ApprovalError(404, "This approval link is not valid");
  return decide({ userId: r.user_id, requestId: r.id, decision, optionId, actor: currentApprover(r), via });
}

/**
 * WhatsApp button reply "apr:<requestId>:<approve|reject|opt-<optionId>>". Accepted from the
 * owner's approval number, or from the property owner's own number while they are the request's
 * current approver (HHO-12).
 */
export async function decideByWhatsAppButton(userId: string, fromPhone: string, buttonId: string) {
  const m = /^apr:([0-9a-f-]{36}):(approve|reject|opt-([A-Za-z0-9_-]{1,40}))$/.exec(buttonId);
  if (!m) return { handled: false as const };
  const digits = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "").slice(-10);
  const from = digits(fromPhone);
  let actor: DecideInput["actor"] | null = null;
  const { rows } = await pool.query(`SELECT approval_whatsapp FROM workspaces WHERE user_id = $1`, [userId]);
  if (rows[0]?.approval_whatsapp && digits(rows[0].approval_whatsapp) === from) actor = { type: "user", id: userId };
  if (!actor) {
    const { rows: req } = await query(`SELECT approvers, approver_index, user_id FROM approval_requests WHERE id = $1 AND user_id = $2`, [m[1], userId]);
    const current = req[0] ? currentApprover(req[0]) : null;
    if (current?.type === "property_owner") {
      const { rows: o } = await pool.query(`SELECT phone FROM property_owners WHERE id = $1 AND user_id = $2`, [current.id, userId]);
      if (o[0]?.phone && from.length >= 8 && digits(o[0].phone) === from) actor = { type: "property_owner", id: current.id };
    }
  }
  if (!actor) {
    console.warn("[Approvals] WhatsApp approval from a number that is not an approver of this request; ignored");
    return { handled: false as const };
  }
  const decision = m[2] === "reject" ? "reject" : "approve";
  try {
    const r = await decide({ userId, requestId: m[1], decision, optionId: m[3] ?? null, actor, via: "whatsapp" });
    return { handled: true as const, request: r };
  } catch (e) {
    return { handled: true as const, error: e instanceof Error ? e.message : String(e) };
  }
}

// ── Execution after approval ─────────────────────────────────────────────────────────

/** What an executor gets: the request plus its owner and the stored payload (never sent to clients). */
export type ExecutableRequest = ReturnType<typeof requestRow> & { userId: string; payload: Record<string, unknown> };
type Executor = (request: ExecutableRequest) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
const executors: Array<{ match: (key: string) => boolean; run: Executor }> = [];

export function registerExecutor(match: (key: string) => boolean, run: Executor) {
  executors.push({ match, run });
}

/** Called when a request ends without running (rejected or expired), e.g. to release what it held. */
type OutcomeListener = (request: ExecutableRequest, outcome: "rejected" | "expired") => Promise<void>;
const outcomeListeners: Array<{ match: (key: string) => boolean; run: OutcomeListener }> = [];

export function registerOutcomeListener(match: (key: string) => boolean, run: OutcomeListener) {
  outcomeListeners.push({ match, run });
}

function notifyOutcome(row: any, outcome: "rejected" | "expired") {
  const request: ExecutableRequest = { ...requestRow(row), userId: row.user_id, payload: row.payload ?? {} };
  for (const l of outcomeListeners.filter((x) => x.match(request.actionKey))) {
    setImmediate(() => l.run(request, outcome).catch((e) => console.error("[Approvals] outcome listener failed:", e)));
  }
}

/** Runs an approved request once. Without an executor (platform decisions) the decision is the result. */
export async function executeApproved(id: string) {
  const { rows } = await query(
    `UPDATE approval_requests SET status = 'executing', updated_at = now() WHERE id = $1 AND status = 'approved' RETURNING *`,
    [id],
  );
  if (!rows[0]) return;
  const request: ExecutableRequest = { ...requestRow(rows[0]), userId: rows[0].user_id, payload: rows[0].payload ?? {} };
  const executor = executors.find((e) => e.match(request.actionKey));
  let outcome: { ok: boolean; result?: unknown; error?: string };
  try {
    outcome = executor ? await executor.run(request) : { ok: true, result: { decision: "approved", option: request.chosenOption } };
  } catch (e) {
    outcome = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  await pool.query(
    `UPDATE approval_requests SET status = $2, result = $3, error = $4, executed_at = now(), updated_at = now() WHERE id = $1`,
    [id, outcome.ok ? "executed" : "failed", JSON.stringify(outcome.result ?? null), outcome.error ?? null],
  );
  await audit({
    userId: request.userId, actor: { type: "system", label: "Approvals engine" }, action: request.actionKey,
    outcome: outcome.ok ? "executed" : "failed", entityType: "approval_request", entityId: id,
    data: { error: outcome.error ?? null, option: request.chosenOption },
  });
  if (!outcome.ok) {
    await notifyOwner(request.userId, `Approved action failed: ${request.title}`, outcome.error || "The action could not run.", `/app/approvals?id=${id}`).catch(() => {});
  }
}

// ── Scheduler: resume, escalate, expire ──────────────────────────────────────────────

const TICK_LOCK = 0x504c5407; // "PLT\x07"

export async function tick(): Promise<{ resumed: number; escalated: number; expired: number }> {
  const client = await pool.connect();
  const counts = { resumed: 0, escalated: 0, expired: 0 };
  try {
    const lock = await client.query(`SELECT pg_try_advisory_lock($1) AS ok`, [TICK_LOCK]);
    if (!lock.rows[0].ok) return counts;
    try {
      // Approved but not started (e.g. the server restarted right after the decision).
      const ready = await client.query(`SELECT id FROM approval_requests WHERE status = 'approved' ORDER BY decided_at LIMIT 20`);
      for (const r of ready.rows) { await executeApproved(r.id); counts.resumed++; }

      // Interrupted mid-run: never re-run (it may have partly happened); mark failed and tell the owner.
      const stuck = await client.query(
        `UPDATE approval_requests SET status = 'failed', error = 'Interrupted while running', updated_at = now()
         WHERE status = 'executing' AND updated_at < now() - interval '10 minutes' RETURNING id, user_id, title`,
      );
      for (const r of stuck.rows) await notifyOwner(r.user_id, `Approved action interrupted: ${r.title}`, "Check whether it completed.", `/app/approvals?id=${r.id}`).catch(() => {});

      const late = await client.query(
        `SELECT * FROM approval_requests WHERE status = 'pending' AND expires_at < now() ORDER BY expires_at LIMIT 50`,
      );
      for (const r of late.rows) {
        const next = (r.approvers ?? []).length > r.approver_index + 1;
        if (next) {
          const upd = await client.query(
            `UPDATE approval_requests SET approver_index = approver_index + 1, expires_at = now() + make_interval(mins => escalate_after_minutes), updated_at = now()
             WHERE id = $1 AND status = 'pending' AND approver_index = $2 RETURNING *`,
            [r.id, r.approver_index],
          );
          if (!upd.rows[0]) continue;
          // A fresh link for the next approver; the old one stops working.
          const token = crypto.randomBytes(32).toString("base64url");
          await client.query(`UPDATE approval_requests SET token_hash = $2 WHERE id = $1`, [r.id, sha256(token)]);
          await audit({ userId: r.user_id, actor: { type: "system", label: "Approvals engine" }, action: r.action_key, outcome: "escalated",
            entityType: "approval_request", entityId: r.id, data: { to: upd.rows[0].approvers[upd.rows[0].approver_index] } });
          notifyApprovers(upd.rows[0], token, upd.rows[0].approver_index).catch((e) => console.error("[Approvals] notify failed:", e));
          counts.escalated++;
        } else {
          const upd = await client.query(
            `UPDATE approval_requests SET status = 'expired', updated_at = now() WHERE id = $1 AND status = 'pending' RETURNING *`, [r.id],
          );
          if (!upd.rows[0]) continue;
          notifyOutcome(upd.rows[0], "expired");
          await audit({ userId: r.user_id, actor: { type: "system", label: "Approvals engine" }, action: r.action_key, outcome: "expired",
            entityType: "approval_request", entityId: r.id, data: { title: r.title } });
          await notifyOwner(r.user_id, `Approval request expired: ${r.title}`, "Nobody answered in time, so the action did not run.", `/app/approvals?id=${r.id}`).catch(() => {});
          counts.expired++;
        }
      }
      return counts;
    } finally {
      await client.query(`SELECT pg_advisory_unlock($1)`, [TICK_LOCK]);
    }
  } finally {
    client.release();
  }
}

let timer: NodeJS.Timeout | null = null;
export function startApprovalScheduler(intervalMs = 15_000) {
  if (timer) return;
  const run = () => tick().catch((e) => console.warn("[Approvals] tick failed:", e instanceof Error ? e.message : e));
  timer = setInterval(run, intervalMs);
  timer.unref();
  setTimeout(run, 5_000).unref();
}

// ── Settings ─────────────────────────────────────────────────────────────────────────

export async function getSettings(userId: string) {
  const { rows } = await pool.query(`SELECT approval_whatsapp FROM workspaces WHERE user_id = $1`, [userId]);
  return { approvalWhatsapp: (rows[0]?.approval_whatsapp as string | null) ?? null };
}

export async function saveSettings(userId: string, input: any) {
  let phone: string | null = input?.approvalWhatsapp ? String(input.approvalWhatsapp).trim() : null;
  if (phone) {
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 8 || digits.length > 15) throw new ApprovalError(400, "Enter the WhatsApp number with country code, e.g. +971501234567");
    phone = `+${digits}`;
  }
  await getOrCreateWorkspace(userId);
  await pool.query(`UPDATE workspaces SET approval_whatsapp = $2, updated_at = now() WHERE user_id = $1`, [userId, phone]);
  return getSettings(userId);
}
