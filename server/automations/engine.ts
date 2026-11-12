/**
 * PLT-09: running one contact through an automation.
 *
 * All state lives in automation_runs (current step, when to continue, context), so waits of any
 * length survive restarts: the dispatcher simply picks the run up again when next_run_at comes.
 * A run is claimed with a short lease (locked_until) so only one worker moves it at a time.
 *
 * Before every step: exit conditions (replied / unsubscribed / booked), the step limit, and for
 * outreach steps the channel's consent and the allowed hours in the contact's time zone.
 * A step that was in flight when the server stopped is not repeated if it contacts the person
 * or calls out (logged "interrupted"); safe steps (wait, condition, updates) run again.
 */
import pg from "pg";
import { pool } from "../db";
import { getWorkspaceSettings } from "../services/workspace";
import { ACTIONS, type ActionOutcome, type RunContext } from "./actions";
import { nextNodeId, OUTREACH_NODES, settingsSchema, triggerNode, type Graph, type GraphNode, type NodeType, type Settings } from "./definition";
import { isValidTimeZone, nextAllowedTimeAll } from "./logic";
import { locatePhone } from "@shared/phone-timezone";
import { isAutoReply } from "@shared/replies";

const utcTypes = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    oid === pg.types.builtins.TIMESTAMP
      ? (v: string) => new Date(`${v.replace(" ", "T")}Z`)
      : pg.types.getTypeParser(oid, format as "text")) as typeof pg.types.getTypeParser,
};
export const query = (text: string, values?: unknown[]) => pool.query({ text, values, types: utcTypes });

const LEASE_SECONDS = 120;
const STEPS_PER_SLICE = 25;
const SAFE_TO_REPEAT = new Set<NodeType>(["wait", "condition", "update_contact", "update_lead", "request_approval"]);
const CHANGES_CONTACT = new Set<NodeType>(["update_contact", "update_lead", "create_task"]);

// ── Versions (immutable, cached) ─────────────────────────────────────────────────────

export interface Version { id: string; automationId: string; name: string; trigger: any; graph: Graph; settings: Settings }
const versionCache = new Map<string, Version>();

export async function loadVersion(versionId: string): Promise<Version | null> {
  const hit = versionCache.get(versionId);
  if (hit) return hit;
  const { rows } = await pool.query(
    `SELECT v.*, a.name FROM automation_versions v JOIN automations a ON a.id = v.automation_id WHERE v.id = $1`, [versionId],
  );
  if (!rows[0]) return null;
  const v: Version = {
    id: rows[0].id, automationId: rows[0].automation_id, name: rows[0].name, trigger: rows[0].trigger,
    graph: rows[0].graph, settings: settingsSchema.parse(rows[0].settings ?? {}),
  };
  if (versionCache.size > 500) versionCache.delete(versionCache.keys().next().value!);
  versionCache.set(versionId, v);
  return v;
}

// ── Contact context ──────────────────────────────────────────────────────────────────

export async function loadContact(userId: string, contactId: string): Promise<Pick<RunContext, "contact" | "lead"> | null> {
  const { rows } = await pool.query(
    `SELECT gc.*, l.id AS lead_id, l.stage AS lead_stage, l.source_type AS lead_source, l.custom_fields AS lead_custom_fields
     FROM global_contacts gc
     LEFT JOIN LATERAL (SELECT id, stage, source_type, custom_fields FROM leads WHERE global_contact_id = gc.id AND user_id = gc.user_id ORDER BY created_at DESC LIMIT 1) l ON true
     WHERE gc.id = $1 AND gc.user_id = $2`,
    [contactId, userId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    contact: {
      id: r.id,
      name: r.display_name || [r.first_name, r.last_name].filter(Boolean).join(" ") || r.primary_phone || r.primary_email || "Contact",
      firstName: r.first_name, lastName: r.last_name, email: r.primary_email, phone: r.primary_phone, company: r.company,
      tags: r.tags ?? [], customFields: r.custom_fields ?? {}, consent: r.consent ?? {}, timezone: r.timezone ?? null,
    },
    lead: r.lead_id ? { id: r.lead_id, stage: r.lead_stage, source: r.lead_source, customFields: r.lead_custom_fields ?? {} } : null,
  };
}

// ── Exit conditions ──────────────────────────────────────────────────────────────────

/**
 * Why the run must stop now, or null. Checked when a run is picked up and before every step
 * that reaches the contact; replies, bookings and unsubscribes also stop runs at once through
 * their events (exitRunsForContact).
 */
export async function exitReason(userId: string, contact: RunContext["contact"], settings: Settings, since: Date, lead: RunContext["lead"] = null): Promise<string | null> {
  // Unsubscribing from everything = the "unsubscribed" tag. A single channel's opt-out skips that
  // channel's steps (see processRun); turning it off mid-run also exits via the unsubscribed event.
  if (settings.exitOn.includes("unsubscribed") && contact.tags.some((t) => t.toLowerCase() === "unsubscribed")) return "unsubscribed";
  // CMP-04: the person became a customer (their lead is in a won stage).
  if (settings.exitOn.includes("customer") && lead?.stage && (await funnelStages(userId)).won.includes(lead.stage)) return "customer";
  if (settings.exitOn.includes("lost") && lead?.stage && (await funnelStages(userId)).lost.includes(lead.stage)) return "lost";
  const replied = settings.exitOn.includes("replied");
  const booked = settings.exitOn.includes("booked");
  if (!replied && !booked) return null;
  const { rows } = await pool.query(
    `SELECT
       CASE WHEN $4::boolean THEN (SELECT coalesce(json_agg(json_build_object('body', left(x.body, 3000), 'auto', x.auto)), '[]'::json) FROM (
         SELECT m.body, coalesce(m.metadata ->> 'autoReply', '') = 'true' AS auto
         FROM conversations c JOIN conversation_messages m ON m.conversation_id = c.id
         WHERE c.user_id = $1 AND c.global_contact_id = $2 AND m.direction = 'inbound' AND m.occurred_at > $3::timestamptz::timestamp
         ORDER BY m.occurred_at DESC LIMIT 20) x) END AS replies,
       $5::boolean AND EXISTS (SELECT 1 FROM appointments WHERE user_id = $1 AND global_contact_id = $2 AND created_at > $3::timestamptz::timestamp
         AND coalesce(status, '') NOT IN ('cancelled', 'canceled')) AS booked`,
    [userId, contact.id, since, replied, booked],
  );
  // CMP-05: an automatic reply (out of office) is not the person replying.
  const personReplied = ((rows[0].replies ?? []) as Array<{ body: string | null; auto: boolean }>).some((m) => !m.auto && !isAutoReply(m.body));
  return personReplied ? "replied" : rows[0].booked ? "booked" : null;
}

/** Stops every live run of a contact whose automation exits on `reason`. Returns how many stopped. */
export async function exitRunsForContact(userId: string, contactId: string, reason: "replied" | "unsubscribed" | "booked" | "customer" | "lost", at: Date) {
  const { rows } = await query(
    `UPDATE automation_runs r SET status = 'exited', exit_reason = $3, finished_at = now(), next_run_at = now(), updated_at = now(), locked_until = NULL
     FROM automation_versions v
     WHERE r.version_id = v.id AND r.user_id = $1 AND r.global_contact_id = $2 AND r.status IN ('active', 'waiting')
       AND r.started_at < $4::timestamptz::timestamp
       AND coalesce(v.settings -> 'exitOn', '["replied","unsubscribed","booked"]'::jsonb) ? $3
     RETURNING r.id, r.current_node_id`,
    [userId, contactId, reason, at],
  );
  for (const r of rows) {
    await pool.query(
      `INSERT INTO automation_run_steps (run_id, node_id, node_type, status, message, finished_at) VALUES ($1, $2, 'exit', 'exited', $3, now())`,
      [r.id, r.current_node_id ?? "-", `Stopped: contact ${reason}`],
    );
  }
  return rows.length;
}

// ── Enrollment ───────────────────────────────────────────────────────────────────────

/** Puts one contact into an automation (once at a time; re-entry per the automation's setting). */
export async function enroll(version: Version, userId: string, contactId: string, trigger: Record<string, unknown>): Promise<string | null> {
  const first = nextNodeId(version.graph, triggerNode(version.graph).id);
  if (!first) return null;
  const { rows } = await pool.query(
    `INSERT INTO automation_runs (automation_id, version_id, user_id, global_contact_id, current_node_id, context)
     SELECT $1::varchar, $2::varchar, $3::varchar, $4::varchar, $5::text, $6::jsonb
     WHERE EXISTS (SELECT 1 FROM global_contacts WHERE id = $4::varchar AND user_id = $3::varchar AND merged_into_id IS NULL)
       AND ($7::text = 'after_finish' OR NOT EXISTS (SELECT 1 FROM automation_runs WHERE automation_id = $1::varchar AND global_contact_id = $4::varchar))
     ON CONFLICT (automation_id, global_contact_id) WHERE status IN ('active', 'waiting') DO NOTHING
     RETURNING id`,
    [version.automationId, version.id, userId, contactId, first, JSON.stringify({ trigger, steps: {} }), version.settings.reenroll],
  );
  return rows[0]?.id ?? null;
}

/** Many contacts at once (schedule, manual): one statement, same rules as enroll(). */
export async function enrollMany(version: Version, userId: string, opts: { tag?: string | null; contactIds?: string[] }, trigger: Record<string, unknown>) {
  const first = nextNodeId(version.graph, triggerNode(version.graph).id);
  if (!first) return 0;
  const { rowCount } = await pool.query(
    `INSERT INTO automation_runs (automation_id, version_id, user_id, global_contact_id, current_node_id, context)
     SELECT $1::varchar, $2::varchar, $3::varchar, gc.id, $4::text, $5::jsonb
     FROM global_contacts gc
     WHERE gc.user_id = $3::varchar AND gc.merged_into_id IS NULL
       AND ($6::text IS NULL OR $6::text = ANY (gc.tags))
       AND ($7::text[] IS NULL OR gc.id = ANY ($7::text[]))
       AND ($8::text = 'after_finish' OR NOT EXISTS (SELECT 1 FROM automation_runs x WHERE x.automation_id = $1::varchar AND x.global_contact_id = gc.id))
     ON CONFLICT (automation_id, global_contact_id) WHERE status IN ('active', 'waiting') DO NOTHING`,
    [version.automationId, version.id, userId, first, JSON.stringify({ trigger, steps: {} }), opts.tag ?? null, opts.contactIds ?? null, version.settings.reenroll],
  );
  return rowCount ?? 0;
}

// ── Processing ───────────────────────────────────────────────────────────────────────

/**
 * Claims up to `limit` due runs (paused automations wait). Each claim gets a fresh token:
 * only the worker holding it may move the run, so a run is never processed twice at once.
 */
export async function claimDueRuns(limit: number): Promise<Array<{ id: string; token: string }>> {
  const { rows } = await pool.query(
    `UPDATE automation_runs SET locked_until = now() + make_interval(secs => $2), lock_token = gen_random_uuid()::text, updated_at = now()
     WHERE id IN (
       SELECT r.id FROM automation_runs r JOIN automations a ON a.id = r.automation_id AND a.status = 'active'
       WHERE r.status IN ('active', 'waiting') AND r.next_run_at <= now() AND (r.locked_until IS NULL OR r.locked_until < now())
       ORDER BY r.next_run_at LIMIT $1 FOR UPDATE OF r SKIP LOCKED)
     RETURNING id, lock_token`,
    [limit, LEASE_SECONDS],
  );
  return rows.map((r) => ({ id: r.id, token: r.lock_token }));
}

/** Renews the lease if this worker still owns the run. False = it exited or another worker took over: stop. */
async function stillOwner(runId: string, token: string) {
  const { rowCount } = await pool.query(
    `UPDATE automation_runs SET locked_until = now() + make_interval(secs => $3)
     WHERE id = $1 AND lock_token = $2 AND status IN ('active', 'waiting')`,
    [runId, token, LEASE_SECONDS],
  );
  return rowCount === 1;
}

async function logStep(runId: string, node: GraphNode, status: string, message: string, result?: Record<string, unknown>) {
  await pool.query(
    `INSERT INTO automation_run_steps (run_id, node_id, node_type, status, message, result, finished_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())`,
    [runId, node.id, node.type, status, message, result ? JSON.stringify(result) : null],
  );
}

const tzCache = new Map<string, { tz: string; at: number }>();
async function accountTimeZone(userId: string) {
  const hit = tzCache.get(userId);
  if (hit && Date.now() - hit.at < 60_000) return hit.tz;
  const tz = (await getWorkspaceSettings(userId)).timezone || "UTC";
  tzCache.set(userId, { tz, at: Date.now() });
  return tz;
}

/**
 * CMP-04: the time zones a message to this contact must respect — the zone recorded for them (or the legacy
 * custom field), else the zones of their phone number's country / area, else the account's.
 */
export async function contactZones(userId: string, contact: RunContext["contact"]): Promise<string[]> {
  if (isValidTimeZone(contact.timezone)) return [contact.timezone!];
  const custom = contact.customFields?.timezone;
  if (isValidTimeZone(custom)) return [custom as string];
  const account = await accountTimeZone(userId);
  if (contact.phone) {
    const ws = await getWorkspaceSettings(userId).catch(() => null);
    const zones = locatePhone(contact.phone, (ws as any)?.country ?? null)?.zones?.filter((z: string) => isValidTimeZone(z)) ?? [];
    if (zones.length) return zones.slice(0, 6);
  }
  return [account];
}

const funnelCache = new Map<string, { won: string[]; lost: string[]; at: number }>();
async function funnelStages(userId: string): Promise<{ won: string[]; lost: string[] }> {
  const hit = funnelCache.get(userId);
  if (hit && Date.now() - hit.at < 60_000) return hit;
  const { getFunnelSettings } = await import("../inbound/funnel");
  const f = await getFunnelSettings(userId);
  const v = { won: f.wonStages, lost: f.lostStages, at: Date.now() };
  funnelCache.set(userId, v);
  return v;
}

type FinalStatus = "completed" | "exited" | "failed" | "cancelled";

/**
 * Moves one claimed run forward until it waits, finishes or uses up this slice.
 *
 * Steps that reach outside (send, call, notify, task, webhook, approval) are guarded: progress is
 * saved first, the lease is renewed (stops if another worker took over), exits are re-checked,
 * and a "running" log row marks them so a crash never repeats them. Internal steps (wait,
 * condition, updates) are safe to repeat, so they are logged once and saved in batches.
 */
export async function processRun(runId: string, token: string): Promise<void> {
  const { rows } = await query(`SELECT * FROM automation_runs WHERE id = $1 AND lock_token = $2`, [runId, token]);
  const run = rows[0];
  if (!run || !["active", "waiting"].includes(run.status)) return;

  const context: Record<string, any> = { ...(run.context ?? {}), steps: run.context?.steps ?? {} };
  let steps: number = run.steps_taken;
  let current: string | null = run.current_node_id;

  // Every write is conditional on still owning the run (token) and it still being live.
  const save = (nextRunAt: Date | null, status: "active" | "waiting") => pool.query(
    `UPDATE automation_runs SET current_node_id = $3, steps_taken = $4, context = $5, status = $6,
       next_run_at = coalesce($7::timestamptz::timestamp, now()),
       locked_until = CASE WHEN $6 = 'waiting' THEN NULL ELSE locked_until END, updated_at = now()
     WHERE id = $1 AND lock_token = $2 AND status IN ('active', 'waiting')`,
    [run.id, token, current, steps, JSON.stringify(context), status, nextRunAt],
  ).then((r) => r.rowCount === 1);
  const done = (status: FinalStatus, reason: string | null) => pool.query(
    `UPDATE automation_runs SET status = $3, exit_reason = $4, context = $5, steps_taken = $6, current_node_id = $7,
       finished_at = now(), locked_until = NULL, updated_at = now()
     WHERE id = $1 AND lock_token = $2 AND status IN ('active', 'waiting')`,
    [run.id, token, status, reason, JSON.stringify(context), steps, current],
  ).then(() => undefined);

  const version = await loadVersion(run.version_id);
  let loaded = await loadContact(run.user_id, run.global_contact_id);
  if (!version || !loaded) return done("cancelled", !version ? "automation_deleted" : "contact_deleted");

  // A step left "running" means the server stopped in the middle of it.
  const stuck = await pool.query(`SELECT id, node_id, node_type FROM automation_run_steps WHERE run_id = $1 AND status = 'running'`, [run.id]);
  for (const s of stuck.rows) {
    const repeat = SAFE_TO_REPEAT.has(s.node_type);
    await pool.query(`UPDATE automation_run_steps SET status = 'interrupted', message = $2, finished_at = now() WHERE id = $1`,
      [s.id, repeat ? "Interrupted; running it again" : "Interrupted; not repeated, so nothing is sent twice"]);
    if (!repeat && current && s.node_id === current) {
      current = nextNodeId(version.graph, current);
      steps++;
    }
  }

  const stop = async (node: GraphNode, reason: string, message: string) => {
    await logStep(run.id, node, "exited", message);
    return done("exited", reason);
  };

  let dirty = false; // progress not saved yet (only internal steps since the last save)
  for (let i = 0; i < STEPS_PER_SLICE; i++) {
    if (!current) return done("completed", null);
    const node = version.graph.nodes.find((n) => n.id === current);
    if (!node) return done("failed", "missing_step");
    const type = node.type as NodeType;
    const external = !SAFE_TO_REPEAT.has(type) || type === "request_approval";

    if (steps >= version.settings.maxSteps) return stop(node, "max_steps", `Stopped: step limit of ${version.settings.maxSteps} reached`);
    if (i === 0 || external) {
      if (external) {
        if (dirty && !(await save(null, "active"))) return;
        dirty = false;
        if (!(await stillOwner(run.id, token))) return; // exited meanwhile, or another worker took over
      }
      const reason = await exitReason(run.user_id, loaded.contact, version.settings, run.started_at, loaded.lead);
      if (reason) return stop(node, reason, `Stopped: contact ${reason}`);
    }

    const channel = OUTREACH_NODES[type];
    if (channel) {
      if (loaded.contact.consent?.[channel]?.status === "denied") {
        await logStep(run.id, node, "skipped", `Skipped: the contact opted out of ${channel}`);
        context.steps[node.id] = { status: "skipped", reason: "opted_out" };
        current = nextNodeId(version.graph, node.id);
        steps++;
        dirty = true;
        continue;
      }
      // CMP-04: the send window in the contact's own time zone (recorded, else from their phone number, else the account's).
      const zones = await contactZones(run.user_id, loaded.contact);
      const allowedAt = nextAllowedTimeAll(new Date(), zones, version.settings.quietHours);
      if (allowedAt.getTime() > Date.now()) {
        const tz = zones.join(", ");
        await logStep(run.id, node, "deferred", `Outside allowed hours (${tz}); continues ${allowedAt.toISOString()}`, { until: allowedAt.toISOString(), timeZone: tz });
        await save(allowedAt, "waiting");
        return;
      }
    }

    const polling = Boolean(context.approvals?.[node.id]) || Boolean(context.retries?.[node.id]);
    const startedAt = new Date();
    const stepRowId = external
      ? (await pool.query(
          `INSERT INTO automation_run_steps (run_id, node_id, node_type, status, message) VALUES ($1, $2, $3, 'running', $4) RETURNING id`,
          [run.id, node.id, node.type, polling ? "Checking again" : "Started"],
        )).rows[0].id as string
      : null;
    const ctx: RunContext = { ...loaded, trigger: context.trigger ?? {}, steps: context.steps };
    let outcome: ActionOutcome;
    try {
      outcome = await ACTIONS[type]({
        userId: run.user_id,
        run: { id: run.id, automationId: version.automationId, automationName: version.name, stepsTaken: steps, startedAt: run.started_at, context },
        node: { id: node.id, type, label: node.data?.label || type },
        config: node.data?.config ?? {},
        ctx,
      });
    } catch (e: any) {
      outcome = { status: "failed", message: `Error: ${e?.message ?? e}` };
    }
    if (outcome.memory) Object.assign(context, outcome.memory);
    const resultJson = outcome.result ? JSON.stringify(outcome.result) : null;

    // Staying on this step (approval pending, retry later): look again at pollAt / retryAt.
    if (outcome.pollAt || outcome.retryAt) {
      if (polling && !outcome.retryAt) {
        if (stepRowId) await pool.query(`DELETE FROM automation_run_steps WHERE id = $1`, [stepRowId]); // no log line per poll
      } else if (stepRowId) {
        await pool.query(`UPDATE automation_run_steps SET status = 'waiting', message = $2, result = $3, finished_at = now() WHERE id = $1`, [stepRowId, outcome.message, resultJson]);
      } else {
        await logStep(run.id, node, "waiting", outcome.message, outcome.result);
      }
      await save((outcome.pollAt ?? outcome.retryAt)!, "waiting");
      return;
    }

    if (stepRowId) {
      await pool.query(`UPDATE automation_run_steps SET status = $2, message = $3, result = $4, finished_at = now() WHERE id = $1`, [stepRowId, outcome.status, outcome.message, resultJson]);
    } else {
      await pool.query(
        `INSERT INTO automation_run_steps (run_id, node_id, node_type, status, message, result, started_at, finished_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz::timestamp, now())`,
        [run.id, node.id, node.type, outcome.status, outcome.message, resultJson, startedAt],
      );
    }
    context.steps[node.id] = { status: outcome.status, ...(outcome.handle ? { handle: outcome.handle } : {}), ...(outcome.result ?? {}) };
    if (context.retries?.[node.id]) delete context.retries[node.id];
    if (context.approvals?.[node.id]) delete context.approvals[node.id];
    current = nextNodeId(version.graph, node.id, outcome.handle);
    steps++;
    dirty = true;

    // Later steps (conditions, templates) must see what this step changed.
    if (CHANGES_CONTACT.has(type) && outcome.status === "ok") loaded = (await loadContact(run.user_id, run.global_contact_id)) ?? loaded;

    if (outcome.waitUntil) {
      await save(outcome.waitUntil, "waiting");
      return;
    }
    if (external) {
      if (!(await save(null, "active"))) return;
      dirty = false;
    }
  }
  // Slice used up: save, release, and the next tick continues it.
  if (dirty) await save(null, "active");
  await pool.query(`UPDATE automation_runs SET locked_until = NULL WHERE id = $1 AND lock_token = $2`, [run.id, token]);
}
