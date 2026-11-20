/**
 * PLT-09: managing automations. Drafts can be saved half-finished; "Activate" validates
 * everything and publishes an immutable version that new runs use (runs already in progress
 * keep the version they started with). Pausing holds every run where it is.
 */
import { pool } from "../db";
import { DefinitionError, settingsSchema, triggerSchema, validateGraph } from "./definition";
import { enrollMany, loadVersion, query } from "./engine";
import { scheduleNext } from "./dispatcher";

export const AUTOMATION_NAME_MAX = 120;

export class AutomationError extends Error {
  constructor(public status: number, message: string, public nodeId?: string) {
    super(message);
  }
}

const ID = /^[0-9a-f-]{36}$/i;
const STARTER_GRAPH = { nodes: [{ id: "trigger", type: "trigger", position: { x: 250, y: 40 }, data: {} }], edges: [] };

function row(r: any) {
  return {
    id: r.id, name: r.name, description: r.description, status: r.status, trigger: r.trigger, graph: r.graph, settings: r.settings,
    publishedVersionId: r.published_version_id, publishedVersion: r.published_version ?? null, nextScheduleAt: r.next_schedule_at,
    counts: r.counts ?? undefined, createdAt: r.created_at, updatedAt: r.updated_at,
    // CMP-07: why it was paused automatically, and the admin review it waits for
    pausedReason: r.paused_reason ?? null, reviewStatus: r.review_status ?? null,
  };
}

async function load(userId: string, id: string) {
  if (!ID.test(id)) throw new AutomationError(404, "Automation not found");
  const { rows } = await query(
    `SELECT a.*, v.version AS published_version FROM automations a LEFT JOIN automation_versions v ON v.id = a.published_version_id
     WHERE a.id = $1 AND a.user_id = $2`,
    [id, userId],
  );
  if (!rows[0]) throw new AutomationError(404, "Automation not found");
  return rows[0];
}

export async function listAutomations(userId: string) {
  const { rows } = await query(
    `SELECT a.*, v.version AS published_version,
       (SELECT jsonb_build_object(
          'live', count(*) FILTER (WHERE status IN ('active', 'waiting')),
          'completed', count(*) FILTER (WHERE status = 'completed'),
          'exited', count(*) FILTER (WHERE status = 'exited'),
          'failed', count(*) FILTER (WHERE status IN ('failed', 'cancelled')))
        FROM automation_runs WHERE automation_id = a.id) AS counts
     FROM automations a LEFT JOIN automation_versions v ON v.id = a.published_version_id
     WHERE a.user_id = $1 ORDER BY a.updated_at DESC`,
    [userId],
  );
  return rows.map(row);
}

export async function getAutomation(userId: string, id: string) {
  return row(await load(userId, id));
}

/** Light checks for drafts: the right shape and size, not completeness. */
function draftParts(input: any) {
  const out: Record<string, unknown> = {};
  if (input.name !== undefined) {
    const name = String(input.name ?? "").trim();
    if (!name || name.length > AUTOMATION_NAME_MAX) throw new AutomationError(400, `Name is required (up to ${AUTOMATION_NAME_MAX} characters)`);
    out.name = name;
  }
  if (input.description !== undefined) out.description = input.description ? String(input.description).slice(0, 1000) : null;
  if (input.trigger !== undefined) {
    if (!input.trigger || typeof input.trigger !== "object" || typeof input.trigger.type !== "string") throw new AutomationError(400, "Invalid trigger");
    out.trigger = input.trigger;
  }
  if (input.graph !== undefined) {
    const g = input.graph;
    if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges) || g.nodes.length > 101 || g.edges.length > 300) throw new AutomationError(400, "Invalid diagram");
    if (JSON.stringify(g).length > 500_000) throw new AutomationError(400, "The diagram is too large");
    out.graph = g;
  }
  if (input.settings !== undefined) {
    const parsed = settingsSchema.safeParse(input.settings);
    if (!parsed.success) throw new AutomationError(400, `Settings: ${parsed.error.issues[0].message}`);
    out.settings = parsed.data;
  }
  return out;
}

export async function createAutomation(userId: string, input: any) {
  const parts = draftParts({ name: input?.name ?? "New automation", ...input });
  const { rows } = await pool.query(
    `INSERT INTO automations (user_id, name, description, trigger, graph, settings) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, parts.name, parts.description ?? null, JSON.stringify(parts.trigger ?? { type: "lead_created", config: {} }),
      JSON.stringify(parts.graph ?? STARTER_GRAPH), JSON.stringify(parts.settings ?? settingsSchema.parse({}))],
  );
  return getAutomation(userId, rows[0].id);
}

export async function updateAutomation(userId: string, id: string, input: any) {
  await load(userId, id);
  const parts = draftParts(input ?? {});
  const cols = Object.keys(parts);
  if (!cols.length) throw new AutomationError(400, "Nothing to update");
  const sets = cols.map((c, i) => `${c} = $${i + 3}`);
  await pool.query(
    `UPDATE automations SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 AND user_id = $2`,
    [id, userId, ...cols.map((c) => (typeof parts[c] === "object" && parts[c] !== null ? JSON.stringify(parts[c]) : parts[c]))],
  );
  return getAutomation(userId, id);
}

/** Validates the draft and publishes it as a new version; new runs use it. */
export async function activateAutomation(userId: string, id: string) {
  const a = await load(userId, id);
  // CMP-07: paused for its bounce / complaint rate, it waits for an admin's review.
  if (a.review_status === "needs_review") throw new AutomationError(409, "Paused for a high bounce or complaint rate: waiting for an admin's review before it can run again");
  if (a.review_status === "blocked") throw new AutomationError(409, "An admin stopped this automation after reviewing its bounce / complaint rate");
  const trigger = triggerSchema.safeParse(a.trigger);
  if (!trigger.success) throw new AutomationError(400, `Trigger: ${trigger.error.issues[0].message}`, "trigger");
  let graph;
  try {
    graph = validateGraph(a.graph);
  } catch (e) {
    if (e instanceof DefinitionError) throw new AutomationError(400, e.message, e.nodeId);
    throw e;
  }
  const settings = settingsSchema.parse(a.settings ?? {});
  // CMP-07: marketing messages with banned words or a high spam score don't go live.
  const { graphContentProblems, describeBlock } = await import("../messaging-limits/service");
  const blocked = await graphContentProblems(graph);
  if (blocked.length) throw new AutomationError(400, `"${blocked[0].label}": ${describeBlock(blocked[0].verdict)}`, blocked[0].nodeId);
  const next = await scheduleNext(userId, trigger.data);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT 1 FROM automations WHERE id = $1 FOR UPDATE`, [id]);
    const { rows } = await client.query(
      `INSERT INTO automation_versions (automation_id, version, trigger, graph, settings)
       VALUES ($1::varchar, (SELECT coalesce(max(version), 0) + 1 FROM automation_versions WHERE automation_id = $1::varchar), $2, $3, $4) RETURNING id`,
      [id, JSON.stringify(trigger.data), JSON.stringify(graph), JSON.stringify(settings)],
    );
    await client.query(
      `UPDATE automations SET status = 'active', published_version_id = $2, next_schedule_at = $3::timestamptz::timestamp, updated_at = now() WHERE id = $1`,
      [id, rows[0].id, next],
    );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  return getAutomation(userId, id);
}

export async function pauseAutomation(userId: string, id: string) {
  await load(userId, id);
  await pool.query(`UPDATE automations SET status = 'paused', updated_at = now() WHERE id = $1 AND user_id = $2 AND status = 'active'`, [id, userId]);
  return getAutomation(userId, id);
}

export async function deleteAutomation(userId: string, id: string) {
  await load(userId, id);
  await pool.query(`DELETE FROM automations WHERE id = $1 AND user_id = $2`, [id, userId]);
}

/** Enrolls chosen contacts (or everyone with a tag) into an active automation. */
export async function enrollContacts(userId: string, id: string, input: any) {
  const a = await load(userId, id);
  if (a.status !== "active" || !a.published_version_id) throw new AutomationError(409, "Activate the automation first");
  let contactIds = Array.isArray(input?.contactIds) ? input.contactIds.filter((x: unknown) => typeof x === "string" && ID.test(x)).slice(0, 10_000) : null;
  // CAL-04: a contact list or segment (its people as they are now).
  if (typeof input?.listId === "string" && ID.test(input.listId)) {
    const { memberIds } = await import("../contact-lists/service");
    contactIds = (await memberIds(userId, input.listId)).slice(0, 10_000);
    if (!contactIds.length) throw new AutomationError(400, "That list has nobody in it");
  }
  const tag = typeof input?.tag === "string" && input.tag.trim() ? input.tag.trim().slice(0, 50) : null;
  if (!contactIds?.length && !tag && input?.all !== true) throw new AutomationError(400, "Choose contacts, a list, a tag, or all contacts");
  const version = await loadVersion(a.published_version_id);
  if (!version) throw new AutomationError(409, "Activate the automation first");
  const enrolled = await enrollMany(version, userId, { tag, contactIds: contactIds?.length ? contactIds : undefined }, { type: "manual", at: new Date().toISOString() });
  return { enrolled };
}

export async function listRuns(userId: string, automationId: string, opts: { status?: string; limit?: number; before?: string } = {}) {
  await load(userId, automationId);
  const where = ["r.automation_id = $1", "r.user_id = $2"];
  const params: unknown[] = [automationId, userId];
  if (opts.status === "live") where.push("r.status IN ('active', 'waiting')");
  else if (opts.status && opts.status !== "all") { params.push(opts.status); where.push(`r.status = $${params.length}`); }
  if (opts.before) {
    if (Number.isNaN(Date.parse(opts.before))) throw new AutomationError(400, "Invalid cursor");
    params.push(opts.before); where.push(`r.started_at < $${params.length}::timestamp`);
  }
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
  params.push(limit);
  const { rows } = await query(
    `SELECT r.id, r.status, r.current_node_id, r.next_run_at, r.steps_taken, r.exit_reason, r.started_at, r.finished_at, r.global_contact_id,
            coalesce(gc.display_name, nullif(concat_ws(' ', gc.first_name, gc.last_name), ''), gc.primary_phone, gc.primary_email, 'Contact') AS contact_name,
            v.version, to_char(r.started_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS cursor_at
     FROM automation_runs r JOIN global_contacts gc ON gc.id = r.global_contact_id JOIN automation_versions v ON v.id = r.version_id
     WHERE ${where.join(" AND ")} ORDER BY r.started_at DESC LIMIT $${params.length}`,
    params,
  );
  return {
    data: rows.map((r) => ({
      id: r.id, status: r.status, currentNodeId: r.current_node_id, nextRunAt: r.next_run_at, stepsTaken: r.steps_taken, exitReason: r.exit_reason,
      startedAt: r.started_at, finishedAt: r.finished_at, contact: { id: r.global_contact_id, name: r.contact_name }, version: r.version,
    })),
    nextCursor: rows.length === limit ? rows[rows.length - 1].cursor_at : null,
  };
}

/** One contact's run with its step log (each step, time and result). */
export async function getRun(userId: string, runId: string) {
  if (!ID.test(runId)) throw new AutomationError(404, "Run not found");
  const { rows } = await query(
    `SELECT r.*, a.name AS automation_name, v.graph,
            coalesce(gc.display_name, nullif(concat_ws(' ', gc.first_name, gc.last_name), ''), gc.primary_phone, gc.primary_email, 'Contact') AS contact_name
     FROM automation_runs r JOIN automations a ON a.id = r.automation_id JOIN automation_versions v ON v.id = r.version_id
     JOIN global_contacts gc ON gc.id = r.global_contact_id
     WHERE r.id = $1 AND r.user_id = $2`,
    [runId, userId],
  );
  const r = rows[0];
  if (!r) throw new AutomationError(404, "Run not found");
  const steps = await query(`SELECT * FROM automation_run_steps WHERE run_id = $1 ORDER BY started_at, id`, [runId]);
  const labels = new Map<string, string>((r.graph?.nodes ?? []).map((n: any) => [n.id, n.data?.label || n.type]));
  return {
    id: r.id, automationId: r.automation_id, automationName: r.automation_name, status: r.status, exitReason: r.exit_reason,
    currentNodeId: r.current_node_id, currentStep: r.current_node_id ? labels.get(r.current_node_id) ?? r.current_node_id : null,
    nextRunAt: r.next_run_at, stepsTaken: r.steps_taken, startedAt: r.started_at, finishedAt: r.finished_at,
    contact: { id: r.global_contact_id, name: r.contact_name }, trigger: r.context?.trigger ?? {},
    steps: steps.rows.map((s) => ({
      id: s.id, nodeId: s.node_id, label: labels.get(s.node_id) ?? s.node_type, type: s.node_type, status: s.status,
      message: s.message, result: s.result, startedAt: s.started_at, finishedAt: s.finished_at,
    })),
  };
}

export async function cancelRun(userId: string, runId: string) {
  if (!ID.test(runId)) throw new AutomationError(404, "Run not found");
  const { rows } = await pool.query(
    `UPDATE automation_runs SET status = 'cancelled', exit_reason = 'cancelled', finished_at = now(), locked_until = NULL, updated_at = now()
     WHERE id = $1 AND user_id = $2 AND status IN ('active', 'waiting') RETURNING id, current_node_id`,
    [runId, userId],
  );
  if (!rows[0]) throw new AutomationError(409, "This run is not in progress");
  await pool.query(
    `INSERT INTO automation_run_steps (run_id, node_id, node_type, status, message, finished_at) VALUES ($1, $2, 'exit', 'exited', 'Stopped by a person', now())`,
    [runId, rows[0].current_node_id ?? "-"],
  );
}
