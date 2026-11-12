/**
 * PRO-04: usage of each source per workspace, and what it costs.
 *
 *   Each connector call goes through a Meter: before a call it checks the source's rate limits (PRO-01, shared by all
 *   accounts; a minute limit waits, a day limit stops) and that the workspace has the credits for it; after a page it
 *   adds the prospects found. Usage is written to prospect_usage (calls, prospects added, credits, provider cost) and
 *   the credits are taken from the workspace's balance (credit_transactions, type "usage") as it goes, in whole credits.
 *
 * Prices are set per source (Admin → Prospecting): credits per call and per new prospect, and the provider's cost.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { ProspectPolicyError, takeSourceQuota, type Source } from "./policy";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Takes up to `credits` from the balance (never below zero), with a unique reference. Returns what was taken. */
export async function chargeCredits(userId: string, credits: number, reference: string, description: string): Promise<number> {
  if (credits <= 0) return 0;
  const client = await pool.connect();
  try {
    await utcQuery(client, "BEGIN");
    const { rows: done } = await utcQuery(client, `SELECT 1 FROM credit_transactions WHERE user_id = $1 AND reference = $2`, [userId, reference]);
    if (done[0]) { await utcQuery(client, "COMMIT"); return 0; }
    const { rows } = await utcQuery(client, `SELECT credits FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const take = Math.min(credits, Math.max(0, Number(rows[0]?.credits) || 0));
    if (take > 0) {
      await utcQuery(client, `UPDATE users SET credits = credits - $2 WHERE id = $1`, [userId, take]);
      await utcQuery(client, `INSERT INTO credit_transactions (user_id, type, amount, description, reference) VALUES ($1, 'usage', $2, $3, $4)`,
        [userId, -take, description.slice(0, 300), reference]);
    }
    await utcQuery(client, "COMMIT");
    return take;
  } catch (e) {
    await utcQuery(client, "ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function creditBalance(userId: string): Promise<number> {
  const { rows } = await utcQuery(pool, `SELECT credits FROM users WHERE id = $1`, [userId]);
  return Number(rows[0]?.credits) || 0;
}

export type MeterAction = "search" | "enrich" | "details" | "import" | "research";

/** Counts one connector run (calls, prospects added) for a workspace and charges it. */
export class Meter {
  calls = 0;
  results = 0;
  private charged = 0;
  private usageId: string | null = null;
  private flushes = 0;

  constructor(readonly userId: string, readonly source: Source, readonly action: MeterAction, readonly searchId: string | null = null,
              private readonly opts: { maxWaitMs?: number } = {}) {}

  get owed() { return this.calls * this.source.creditsPerCall + this.results * this.source.creditsPerResult; }

  /** Before each provider call: rate limits (waits out a minute limit) and enough credits for it. */
  async beforeCall() {
    const perCall = this.source.creditsPerCall;
    if (perCall > 0 || this.source.creditsPerResult > 0) {
      const need = Math.ceil(this.owed + perCall) - this.charged;
      if (need > 0 && (await creditBalance(this.userId)) < need) {
        throw new ProspectPolicyError(402, "no_credits", `Not enough credits for "${this.source.name}" (${perCall} per call${this.source.creditsPerResult ? `, ${this.source.creditsPerResult} per prospect` : ""}). Buy credits and run the search again.`);
      }
    }
    // IND-06: the plan's prospect-data allowance.
    const { checkUsage } = await import("../usage/service");
    const allowed = await checkUsage(this.userId, "prospect_lookup", 1);
    if (!allowed.allowed) throw new ProspectPolicyError(402, "usage_limit", allowed.message ?? "Prospect data allowance used up");
    const maxWait = this.opts.maxWaitMs ?? 65_000;
    const started = Date.now();
    for (;;) {
      const q = await takeSourceQuota(this.source);
      if (q.ok) break;
      if (q.window === "day" || Date.now() - started + q.retryAfterSeconds * 1000 > maxWait) {
        throw new ProspectPolicyError(429, "rate_limited", `"${this.source.name}" allows no more calls this ${q.window}; try again in ${q.retryAfterSeconds}s`);
      }
      await sleep(q.retryAfterSeconds * 1000);
    }
    this.calls++;
  }

  added(n: number) { this.results += n; }

  /** The provider refused the last call ("too many requests"): it isn't charged (it still counted for the rate limit). */
  notBilled() { this.calls = Math.max(0, this.calls - 1); }

  private metered = 0;

  /** Writes the usage and charges what is owed so far (whole credits; `final` rounds the rest up). */
  async flush(final = false) {
    if (!this.calls && !this.results && !this.usageId) return;
    // IND-06: provider calls since the last flush count as prospect lookups for the plan.
    if (this.calls > this.metered) {
      const { recordUsage } = await import("../usage/service");
      await recordUsage(this.userId, "prospect_lookup", this.calls - this.metered, { meta: { source: this.source.key, action: this.action } });
      this.metered = this.calls;
    }
    const due = (final ? Math.ceil(this.owed - 1e-9) : Math.floor(this.owed + 1e-9)) - this.charged;
    if (due > 0) {
      this.flushes++;
      const taken = await chargeCredits(this.userId, due, `prospecting:${this.searchId ?? "x"}:${this.source.key}:${this.action}:${Date.now()}:${this.flushes}`,
        `Prospecting: ${this.source.name} (${this.action})`);
      this.charged += due; // what the usage cost, even if the balance ran out (the shortfall shows in the usage report)
      if (taken < due) console.warn(`[Prospecting] ${this.userId}: balance covered ${taken} of ${due} credits for ${this.source.key}`);
    }
    const cost = this.source.costPerCallUsd === null ? null : this.calls * this.source.costPerCallUsd;
    if (!this.usageId) {
      const { rows } = await utcQuery(pool,
        `INSERT INTO prospect_usage (user_id, search_id, source_key, action, calls, results, credits, cost_usd) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [this.userId, this.searchId, this.source.key, this.action, this.calls, this.results, this.charged, cost]);
      this.usageId = rows[0].id;
    } else {
      await utcQuery(pool, `UPDATE prospect_usage SET calls = $2, results = $3, credits = $4, cost_usd = $5 WHERE id = $1`,
        [this.usageId, this.calls, this.results, this.charged, cost]);
    }
  }
}

/** A workspace's usage per source and month (or the whole platform's for admins). */
export async function usageReport(opts: { userId?: string | null; months?: number }) {
  const months = Math.max(1, Math.min(24, opts.months ?? 3));
  const { rows } = await utcQuery(pool,
    `SELECT to_char(date_trunc('month', u.created_at), 'YYYY-MM') AS month, u.source_key, s.name AS source_name, u.action,
            ${opts.userId ? "" : "u.user_id, us.email,"}
            sum(u.calls)::int AS calls, sum(u.results)::int AS results, sum(u.credits)::int AS credits, sum(u.cost_usd)::float AS cost_usd
     FROM prospect_usage u JOIN prospect_sources s ON s.key = u.source_key ${opts.userId ? "" : "JOIN users us ON us.id = u.user_id"}
     WHERE u.created_at >= date_trunc('month', now()) - make_interval(months => $1) ${opts.userId ? "AND u.user_id = $2" : ""}
     GROUP BY 1, 2, 3, 4 ${opts.userId ? "" : ", u.user_id, us.email"} ORDER BY 1 DESC, 2`,
    opts.userId ? [months - 1, opts.userId] : [months - 1]);
  return rows.map((r: any) => ({
    month: r.month, sourceKey: r.source_key, sourceName: r.source_name, action: r.action, userId: r.user_id, email: r.email,
    calls: r.calls, results: r.results, credits: r.credits, costUsd: r.cost_usd,
  }));
}
