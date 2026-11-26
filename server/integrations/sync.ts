/**
 * PLT-08: scheduled sync for integration connections.
 *
 * Every 10 s: refresh tokens expiring within 10 minutes, then claim connections whose sync is
 * due (service.claimDueConnections, safe with several app instances) and run them:
 *   - on BullMQ ("integration-sync" queue) when ENABLE_BULLMQ=true and Redis is up;
 *   - otherwise in this process, at most 3 at a time.
 * Retries and backoff live in service.runSync (2, 4, 8 … up to 60 minutes; broken after 5
 * failures), so both backends behave the same. Disconnecting removes any queued job, and
 * runSync ignores disconnected connections.
 */
import { claimDueConnections, connectionsNeedingRefresh, getAccessToken, runSync } from "./service";

// Short enough for mailboxes, which are checked every 20 s (a connection only runs when its own sync is due).
const TICK_MS = 10_000;
const LOCAL_CONCURRENCY = 3;
const QUEUE_NAME = "integration-sync";

let timer: NodeJS.Timeout | null = null;
let ticking = false;
let tickAgain = false;
const running = new Set<string>();
const runAgain = new Set<string>();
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
    worker = new Worker(
      QUEUE_NAME,
      async (job) => {
        const r = await runSync(job.data.connectionId, job.data.mode);
        return r;
      },
      { connection: getRedisConnection(), concurrency: LOCAL_CONCURRENCY },
    );
    worker.on("error", (e: Error) => console.error("[Integrations] sync worker error:", e.message));
    console.log("[Integrations] sync jobs run on BullMQ");
    return true;
  } catch (e: any) {
    console.warn("[Integrations] BullMQ unavailable, syncing in-process:", e?.message);
    queue = null;
    return false;
  }
}

/** Queue (or run) one sync. */
export async function enqueueSync(connectionId: string, mode?: "full" | "incremental") {
  if (await bullmq()) {
    // attempts: 1 — retries/backoff are scheduled by runSync via next_sync_at
    await queue.add("sync", { connectionId, mode }, { jobId: `sync:${connectionId}:${Date.now()}`, attempts: 1, removeOnComplete: 100, removeOnFail: 100 });
    return;
  }
  if (running.has(connectionId) || running.size >= LOCAL_CONCURRENCY) return; // claimed again next tick
  running.add(connectionId);
  runSync(connectionId, mode)
    .catch((e) => console.error("[Integrations] sync crashed:", e))
    .finally(() => {
      running.delete(connectionId);
      if (runAgain.delete(connectionId)) void syncSoon(connectionId);
    });
}

/**
 * A provider learned that new data is waiting (e.g. Airbnb's open inbox page showed a new message): make the
 * connection's sync due now and run the scheduler at once. Claiming stays atomic, so a sync is never doubled. When this
 * connection's sync is running here, the new data may have come after it read: it runs once more when it ends (and
 * only then: other repeated requests are dropped as before). A working connection only: a broken one waits for its
 * owner to reconnect.
 */
export async function syncSoon(connectionId: string) {
  if (running.has(connectionId)) { runAgain.add(connectionId); return; }
  const { pool } = await import("../db");
  await pool.query(`UPDATE integration_connections SET next_sync_at = now() WHERE id = $1 AND status = 'connected'`, [connectionId]);
  void tick();
}

/** Remove queued jobs of a connection (disconnect). */
export async function cancelSyncJobs(connectionId: string) {
  if (!queue) return;
  try {
    const jobs = await queue.getJobs(["waiting", "delayed"]);
    await Promise.all(jobs.filter((j: any) => j?.data?.connectionId === connectionId).map((j: any) => j.remove()));
  } catch (e: any) {
    console.warn("[Integrations] could not remove queued sync jobs:", e?.message);
  }
}

export async function tick() {
  if (ticking) { tickAgain = true; return; } // asked during a round (syncSoon): one more round right after
  ticking = true;
  tickAgain = false;
  try {
    for (const id of await connectionsNeedingRefresh()) {
      await getAccessToken(id).catch(() => {}); // failures mark the connection broken
    }
    const capacity = queue ? 20 : Math.max(LOCAL_CONCURRENCY - running.size, 0);
    if (capacity > 0) for (const id of await claimDueConnections(capacity)) await enqueueSync(id);
  } catch (e) {
    console.error("[Integrations] scheduler tick failed:", e);
  } finally {
    ticking = false;
    if (tickAgain) void tick();
  }
}

export function startIntegrationScheduler() {
  if (timer) return;
  timer = setInterval(() => void tick(), TICK_MS);
  timer.unref?.();
  setTimeout(() => void tick(), 5_000).unref?.();
}

export async function stopIntegrationScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
  await worker?.close().catch(() => {});
  await queue?.close().catch(() => {});
}
