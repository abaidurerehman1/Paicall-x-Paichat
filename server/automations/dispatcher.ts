/**
 * PLT-09: the automation loop (every second while there is work, otherwise every 2 s).
 *   1. events (automation_events outbox) → exits first (replied — not by an automatic reply, CMP-05 — / unsubscribed / booked), then
 *      enrollment into automations whose trigger matches
 *   2. schedule triggers that are due → enroll their audience
 *   3. overdue tasks → task_overdue events (every minute)
 *   4. due runs → claimed with a lease + token and processed:
 *        on BullMQ ("automation-runs") when ENABLE_BULLMQ=true and Redis is up,
 *        otherwise in this process (WORKERS at a time)
 *   5. processed events older than 7 days are removed (hourly)
 * Durability comes from Postgres: waits, positions and retries are rows, so a restart (or a
 * lost queue job) only delays a run until the next claim.
 */
import { pool } from "../db";
import { claimDueRuns, enroll, enrollMany, exitRunsForContact, loadVersion, processRun, type Version } from "./engine";
import { nextScheduleTime } from "./logic";
import { getWorkspaceSettings } from "../services/workspace";
import { noteInboundReply } from "../replies/service";

const WORKERS = Number(process.env.AUTOMATION_WORKERS) || 16;
const EVENT_BATCH = 500;
const QUEUE_NAME = "automation-runs";

let timer: NodeJS.Timeout | null = null;
let ticking = false;
let lastTaskScan = 0;
let lastCleanup = 0;
const inFlight = new Set<string>();
let queue: any = null;
let worker: any = null;

async function bullmq(): Promise<boolean> {
  if (process.env.ENABLE_BULLMQ !== "true" || !process.env.REDIS_URL) return false;
  if (queue) return true;
  try {
    const [{ Queue, Worker }, { getRedisConnection, isRedisAvailable }] = await Promise.all([
      import("bullmq"),
      import("../infrastructure/bullmq/redis-connection"),
    ]);
    if (!isRedisAvailable()) return false;
    queue = new Queue(QUEUE_NAME, { connection: getRedisConnection() });
    worker = new Worker(QUEUE_NAME, async (job) => processRun(job.data.runId, job.data.token), { connection: getRedisConnection(), concurrency: WORKERS });
    worker.on("error", (e: Error) => console.error("[Automations] worker error:", e.message));
    console.log("[Automations] runs execute on BullMQ");
    return true;
  } catch (e: any) {
    console.warn("[Automations] BullMQ unavailable, running in-process:", e?.message);
    queue = null;
    return false;
  }
}

// ── 1. Events ────────────────────────────────────────────────────────────────────────

function matches(trigger: any, event: { type: string; payload: Record<string, any> }): boolean {
  if (!trigger || trigger.type !== event.type) return false;
  const c = trigger.config ?? {};
  const p = event.payload ?? {};
  const same = (a: unknown, b: unknown) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();
  switch (event.type) {
    case "lead_created": return !c.source || same(c.source, p.source);
    case "form_submitted": return !c.formId || same(c.formId, p.formId);
    case "message_received": return !c.channel || same(c.channel, p.channel);
    case "call_completed":
      // Without an outcome filter react once per call (when it ends); with one, when that outcome is known.
      if (c.outcome) return same(c.outcome, p.outcome) && (!c.status || same(c.status, p.status));
      return p.phase === "ended" && (!c.status || same(c.status, p.status));
    case "booking": return same(c.event || "created", p.event);
    case "task_overdue": return true;
    case "lead_stage_changed": return same(c.stage, p.stage) && (!c.pipelineId || same(c.pipelineId, p.pipelineId));
    default: return false;
  }
}

/** PRO-06: a contacted prospect replied, booked, unsubscribed or became a customer (its own errors never stop the batch). */
async function prospectEvent(userId: string, contactId: string, type: "replied" | "booked" | "unsubscribed" | "customer", detail: { messageId?: string | null } = {}) {
  try {
    const { onContactEvent } = await import("../prospecting/outreach");
    await onContactEvent(userId, contactId, type, detail);
  } catch (err: any) {
    console.error(`[Automations] prospect ${type} not recorded:`, err?.message ?? err);
  }
}

async function processEvents(): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: events } = await client.query(
      `SELECT *, to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_iso FROM automation_events
       WHERE processed_at IS NULL ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED`, [EVENT_BATCH],
    );
    if (!events.length) {
      await client.query("COMMIT");
      return 0;
    }
    const users = [...new Set(events.map((e) => e.user_id))];
    const { rows: live } = await client.query(
      `SELECT a.id, a.user_id, a.published_version_id, v.trigger FROM automations a JOIN automation_versions v ON v.id = a.published_version_id
       WHERE a.user_id = ANY ($1) AND a.status = 'active'`,
      [users],
    );
    for (const e of events) {
      if (!e.global_contact_id) continue;
      const at = new Date(e.at_iso);
      try {
        if (e.type === "message_received") {
          // CMP-05: the reply is linked to its campaign first; an automatic reply (out of office) doesn't stop the sequence.
          const reply = e.payload?.messageId
            ? await noteInboundReply(e.user_id, String(e.payload.messageId)).catch((err) => {
                console.error("[Automations] campaign reply not recorded:", err?.message ?? err);
                return { autoReply: false };
              })
            : { autoReply: false };
          if (!reply.autoReply) {
            await exitRunsForContact(e.user_id, e.global_contact_id, "replied", at);
            await prospectEvent(e.user_id, e.global_contact_id, "replied", { messageId: e.payload?.messageId ?? null });
          }
        }
        if (e.type === "unsubscribed") {
          await exitRunsForContact(e.user_id, e.global_contact_id, "unsubscribed", at);
          await prospectEvent(e.user_id, e.global_contact_id, "unsubscribed");
        }
        if (e.type === "booking" && e.payload?.event === "created") {
          await exitRunsForContact(e.user_id, e.global_contact_id, "booked", at);
          await prospectEvent(e.user_id, e.global_contact_id, "booked");
        }
        // CMP-04: became a customer (lead moved to a won stage); IND-05: or lost (e.g. a quote declined).
        if (e.type === "lead_stage_changed" && e.payload?.stage) {
          const { getFunnelSettings } = await import("../inbound/funnel");
          const funnel = await getFunnelSettings(e.user_id);
          const stage = String(e.payload.stage);
          if (funnel.wonStages.includes(stage)) {
            await exitRunsForContact(e.user_id, e.global_contact_id, "customer", at);
            await prospectEvent(e.user_id, e.global_contact_id, "customer");
          } else if (funnel.lostStages.includes(stage)) {
            await exitRunsForContact(e.user_id, e.global_contact_id, "lost", at);
          }
        }
        for (const a of live) {
          if (a.user_id !== e.user_id || !matches(a.trigger, e)) continue;
          const version = await loadVersion(a.published_version_id);
          if (version) await enroll(version, e.user_id, e.global_contact_id, { type: e.type, ...e.payload });
        }
      } catch (err: any) {
        console.error(`[Automations] event ${e.id} (${e.type}) failed:`, err?.message ?? err);
      }
    }
    await client.query(`UPDATE automation_events SET processed_at = now() WHERE id = ANY ($1)`, [events.map((e) => e.id)]);
    await client.query("COMMIT");
    return events.length;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ── 2. Schedules ─────────────────────────────────────────────────────────────────────

export async function scheduleNext(userId: string, trigger: any): Promise<Date | null> {
  if (trigger?.type !== "schedule") return null;
  const tz = (await getWorkspaceSettings(userId)).timezone || "UTC";
  return nextScheduleTime(new Date(), tz, trigger.config);
}

async function runSchedules() {
  const { rows } = await pool.query(
    `SELECT id, user_id, published_version_id, next_schedule_at::text AS due FROM automations
     WHERE status = 'active' AND next_schedule_at IS NOT NULL AND next_schedule_at <= now() LIMIT 20`,
  );
  for (const a of rows) {
    const version = await loadVersion(a.published_version_id);
    if (!version) continue;
    const next = await scheduleNext(a.user_id, version.trigger);
    // Only the instance that moves the schedule forward enrolls (safe with several instances).
    const claimed = await pool.query(
      `UPDATE automations SET next_schedule_at = $3::timestamptz::timestamp WHERE id = $1 AND next_schedule_at = $2::timestamp RETURNING id`,
      [a.id, a.due, next],
    );
    if (!claimed.rows[0]) continue;
    const n = await enrollMany(version, a.user_id, { tag: version.trigger.config?.tag ?? null }, { type: "schedule", at: new Date().toISOString() });
    console.log(`[Automations] schedule "${version.name}": enrolled ${n}`);
  }
}

// ── 3. Overdue tasks ─────────────────────────────────────────────────────────────────

/** OPS-01: open tasks past their due time, once each (until the due time changes); runs are per contact. */
async function scanOverdueTasks() {
  await pool.query(
    `WITH due AS (
       UPDATE tasks SET overdue_notified_at = now()
       WHERE status IN ('pending', 'accepted', 'in_progress', 'delayed', 'blocked') AND due_at < (now() AT TIME ZONE 'UTC') AND overdue_notified_at IS NULL
       RETURNING id, user_id, contact_id, number, title, type)
     INSERT INTO automation_events (user_id, type, global_contact_id, payload)
     SELECT d.user_id, 'task_overdue', d.contact_id, jsonb_build_object('taskId', d.id, 'number', d.number, 'title', d.title, 'taskType', d.type)
     FROM due d
     WHERE d.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM automations WHERE user_id = d.user_id AND status = 'active')`,
  );
}

// ── 4. Runs ──────────────────────────────────────────────────────────────────────────

async function dispatchRuns(): Promise<number> {
  if (await bullmq()) {
    const claimed = await claimDueRuns(200);
    for (const r of claimed) await queue.add("run", { runId: r.id, token: r.token }, { jobId: `${r.id}:${r.token}`, attempts: 1, removeOnComplete: 1000, removeOnFail: 1000 });
    return claimed.length;
  }
  return fillWorkers();
}

let filling: Promise<number> | null = null;
/** Starts due runs until every in-process worker slot is busy; a finished run refills its slot at once. */
function fillWorkers(): Promise<number> {
  filling ??= (async () => {
    const free = WORKERS - inFlight.size;
    if (free <= 0) return 0;
    const claimed = await claimDueRuns(free);
    for (const r of claimed) {
      inFlight.add(r.id);
      processRun(r.id, r.token)
        .catch((e) => console.error(`[Automations] run ${r.id} crashed:`, e?.message ?? e))
        .finally(() => {
          inFlight.delete(r.id);
          if (timer) setImmediate(() => fillWorkers().catch(() => {}));
        });
    }
    return claimed.length;
  })().finally(() => { filling = null; });
  return filling;
}

export async function tick(): Promise<boolean> {
  if (ticking) return false;
  ticking = true;
  let busy = false;
  try {
    busy = (await processEvents()) > 0 || busy;
    await runSchedules();
    if (Date.now() - lastTaskScan > 60_000) {
      lastTaskScan = Date.now();
      await scanOverdueTasks();
    }
    busy = (await dispatchRuns()) > 0 || busy;
    if (Date.now() - lastCleanup > 3600_000) {
      lastCleanup = Date.now();
      await pool.query(`DELETE FROM automation_events WHERE processed_at < now() - interval '7 days'`);
    }
  } catch (e: any) {
    console.warn("[Automations] tick failed:", e?.message ?? e);
  } finally {
    ticking = false;
  }
  return busy || inFlight.size > 0;
}

export function startAutomationEngine() {
  if (timer) return;
  const loop = async () => {
    const busy = await tick();
    timer = setTimeout(loop, busy ? 1000 : 2000);
    timer.unref();
  };
  timer = setTimeout(loop, 3000);
  timer.unref();
}

export async function stopAutomationEngine() {
  if (timer) clearTimeout(timer);
  timer = null;
  await worker?.close().catch(() => {});
  await queue?.close().catch(() => {});
}

export type { Version };
