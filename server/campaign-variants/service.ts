/**
 * CAL-12: A/B testing in a campaign (Plivo and Twilio + OpenAI agents).
 *
 *   Variants   2–4 per campaign: an agent (of the campaign's engine) and optionally its own first message and
 *              script (instructions added to the agent's prompt), each with a share of the contacts.
 *   Split      every contact gets a variant (contacts.variant_id) so that all of them follow the shares as closely
 *              as possible (shared/ab-testing.ts assignByRatio). Contacts not called yet are re-split when the
 *              variants change; new contacts are split as they come (import, lists, launch, or when dialed).
 *   Dialing    the Plivo / Twilio + OpenAI runs call each contact with its variant's agent and script, and record
 *              the variant on the call (metadata.variantId).
 *   Results    per variant from the CAL-11 call facts, with a significance hint; the winner can be applied to the
 *              rest of the campaign (every contact not finished yet moves to it, the others stop).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { abVerdict, assignByRatio, normalizeVariants, VariantInputError, type VariantStats } from "@shared/ab-testing";
import { costs, funnel } from "@shared/campaign-analytics";
import { callFacts } from "../campaign-analytics/service";
import { zoneOf } from "../campaign-dialing/service";

export class VariantError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const ENGINES = ["plivo", "twilio_openai"];

async function campaignOf(userId: string, campaignId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT c.*, a.telephony_provider FROM campaigns c LEFT JOIN agents a ON a.id = c.agent_id WHERE c.id = $1 AND c.user_id = $2 AND c.deleted_at IS NULL`,
    [campaignId, userId]);
  if (!rows[0]) throw new VariantError(404, "Campaign not found");
  return rows[0];
}

async function variantRows(campaignId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT v.*, a.name AS agent_name,
            (SELECT count(*) FROM contacts k WHERE k.variant_id = v.id)::int AS contacts
     FROM campaign_variants v LEFT JOIN agents a ON a.id = v.agent_id WHERE v.campaign_id = $1 ORDER BY v.created_at, v.name`, [campaignId]);
  return rows;
}

const view = (r: any) => ({
  id: r.id as string, name: r.name as string, agentId: r.agent_id as string, agentName: (r.agent_name ?? null) as string | null,
  firstMessage: r.first_message as string | null, instructions: r.instructions as string | null, weight: r.weight as number,
  status: r.status as "active" | "stopped" | "winner", contacts: r.contacts as number,
});

export async function getVariants(userId: string, campaignId: string) {
  const c = await campaignOf(userId, campaignId);
  return { supported: ENGINES.includes(String(c.telephony_provider ?? "")), campaignAgentId: c.agent_id as string, variants: (await variantRows(campaignId)).map(view) };
}

/** Saves the variant set (an empty list switches A/B off) and re-splits the contacts not called yet. */
export async function saveVariants(userId: string, campaignId: string, raw: unknown) {
  const c = await campaignOf(userId, campaignId);
  let input;
  try {
    input = normalizeVariants(raw);
  } catch (e) {
    if (e instanceof VariantInputError) throw new VariantError(400, e.message);
    throw e;
  }
  if (input.length && !ENGINES.includes(String(c.telephony_provider ?? ""))) {
    throw new VariantError(400, "A/B testing needs a Plivo or Twilio + OpenAI agent on this campaign (ElevenLabs runs its batches with one agent)");
  }
  if (input.length) {
    const { rows: agents } = await utcQuery(pool, `SELECT id, telephony_provider FROM agents WHERE id = ANY ($1::varchar[]) AND user_id = $2`, [input.map((v) => v.agentId), userId]);
    for (const v of input) {
      const a = agents.find((x) => x.id === v.agentId);
      if (!a) throw new VariantError(400, `Variant ${v.name}: agent not found`);
      if (a.telephony_provider !== c.telephony_provider) throw new VariantError(400, `Variant ${v.name}: the agent must use the same calling engine as the campaign's agent`);
    }
  }
  const existing = await variantRows(campaignId);
  const keep = new Set(input.map((v) => v.id).filter(Boolean));
  for (const old of existing) {
    if (keep.has(old.id)) continue;
    const { rows } = await utcQuery(pool, `SELECT EXISTS (SELECT 1 FROM contacts WHERE variant_id = $1 AND attempts > 0) AS used`, [old.id]);
    if (rows[0].used) throw new VariantError(409, `Variant ${old.name} has calls: keep it (set its share to the lowest) or apply a winner instead`);
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('cal12:' || $1))`, [campaignId]);
    await utcQuery(client, `DELETE FROM campaign_variants WHERE campaign_id = $1 AND NOT (id = ANY ($2::varchar[]))`, [campaignId, [...keep]]);
    for (const v of input) {
      if (v.id && existing.some((e) => e.id === v.id)) {
        await utcQuery(client,
          `UPDATE campaign_variants SET name = $2, agent_id = $3, first_message = $4, instructions = $5, weight = $6, status = 'active', updated_at = now() WHERE id = $1`,
          [v.id, v.name, v.agentId, v.firstMessage, v.instructions, v.weight]);
      } else {
        await utcQuery(client,
          `INSERT INTO campaign_variants (user_id, campaign_id, name, agent_id, first_message, instructions, weight) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [userId, campaignId, v.name, v.agentId, v.firstMessage, v.instructions, v.weight]);
      }
    }
    // Contacts not called yet are split again with the new shares.
    await utcQuery(client, `UPDATE contacts SET variant_id = NULL WHERE campaign_id = $1 AND attempts = 0 AND status = 'pending'`, [campaignId]);
    await assignWith(client, campaignId);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  cache.delete(campaignId);
  return getVariants(userId, campaignId);
}

async function assignWith(client: any, campaignId: string): Promise<number> {
  const { rows: vs } = await utcQuery(client,
    `SELECT v.id, v.weight, v.status, (SELECT count(*) FROM contacts k WHERE k.variant_id = v.id)::int AS n
     FROM campaign_variants v WHERE v.campaign_id = $1 AND v.status <> 'stopped'`, [campaignId]);
  if (!vs.length) return 0;
  const { rows: todo } = await utcQuery(client, `SELECT id FROM contacts WHERE campaign_id = $1 AND variant_id IS NULL ORDER BY created_at, id`, [campaignId]);
  if (!todo.length) return 0;
  // After a winner is applied, everything new goes to it.
  const winner = vs.find((v) => v.status === "winner");
  const weights = Object.fromEntries(vs.map((v) => [v.id, winner ? (v.id === winner.id ? 1 : 0) : v.weight]));
  const picks = assignByRatio(Object.fromEntries(vs.map((v) => [v.id, v.n])), weights, todo.length);
  await utcQuery(client,
    `UPDATE contacts k SET variant_id = x.variant FROM unnest($1::varchar[], $2::varchar[]) AS x(id, variant) WHERE k.id = x.id`,
    [todo.map((t) => t.id), picks]);
  return todo.length;
}

/** Gives every contact without a variant its variant (no-op without an A/B test). */
export async function assignVariants(campaignId: string): Promise<number> {
  const { rows } = await utcQuery(pool, `SELECT EXISTS (SELECT 1 FROM campaign_variants WHERE campaign_id = $1) AS ab`, [campaignId]);
  if (!rows[0].ab) return 0;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('cal12:' || $1))`, [campaignId]);
    const n = await assignWith(client, campaignId);
    await client.query("COMMIT");
    return n;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ── Dialing: the agent for a contact ─────────────────────────────────────────────────

type VariantRow = { id: string; agent_id: string; first_message: string | null; instructions: string | null; status: string };
const cache = new Map<string, { at: number; variants: VariantRow[] }>();
const CACHE_MS = 15_000;

async function activeVariants(campaignId: string): Promise<VariantRow[]> {
  const hit = cache.get(campaignId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.variants;
  const { rows } = await utcQuery(pool, `SELECT id, agent_id, first_message, instructions, status FROM campaign_variants WHERE campaign_id = $1 AND status <> 'stopped'`, [campaignId]);
  cache.set(campaignId, { at: Date.now(), variants: rows });
  return rows;
}

/**
 * The agent to call this contact with: the campaign's agent, or — in an A/B test — the contact's variant's agent
 * with the variant's first message and script. `loadAgent` reads an agent row (the engines' own loader).
 */
export async function agentForContact<A extends { id: string; systemPrompt?: string | null; firstMessage?: string | null }>(
  campaignId: string, contact: { id: string; variantId?: string | null }, campaignAgent: A, loadAgent: (id: string) => Promise<A | null>,
): Promise<{ agent: A; variantId: string | null }> {
  const variants = await activeVariants(campaignId);
  if (!variants.length) return { agent: campaignAgent, variantId: null };
  let variantId = contact.variantId ?? null;
  if (!variantId) {
    await assignVariants(campaignId);
    const { rows } = await utcQuery(pool, `SELECT variant_id FROM contacts WHERE id = $1`, [contact.id]);
    variantId = rows[0]?.variant_id ?? null;
  }
  const v = variants.find((x) => x.id === variantId) ?? variants.find((x) => x.status === "winner") ?? variants[0];
  const base = v.agent_id === campaignAgent.id ? campaignAgent : await loadAgent(v.agent_id);
  if (!base) return { agent: campaignAgent, variantId: null };
  return {
    agent: {
      ...base,
      firstMessage: v.first_message ?? base.firstMessage,
      systemPrompt: v.instructions ? `${base.systemPrompt ?? ""}\n\n${v.instructions}`.trim() : base.systemPrompt,
    },
    variantId: v.id,
  };
}

// ── Results and the winner ───────────────────────────────────────────────────────────

export async function variantResults(userId: string, campaignId: string) {
  const c = await campaignOf(userId, campaignId);
  const variants = (await variantRows(campaignId)).map(view);
  const facts = await callFacts(userId, [campaignId], { from: null, to: null }, await zoneOf(c));
  const per = variants.map((v) => {
    const mine = facts.filter((f) => f.variantId === v.id);
    const fn = funnel(mine);
    const cs = costs(mine, fn);
    return {
      ...v, funnel: fn, costs: cs,
      connectRate: fn.dialed ? Math.round((fn.connected / fn.dialed) * 1000) / 10 : null,
      successRate: fn.connected ? Math.round((fn.interested / fn.connected) * 1000) / 10 : null,
      appointmentRate: fn.connected ? Math.round((fn.appointments / fn.connected) * 1000) / 10 : null,
    };
  });
  const stats: VariantStats[] = per.map((p) => ({ id: p.id, name: p.name, trials: p.funnel.connected, successes: p.funnel.interested }));
  return { variants: per, verdict: abVerdict(stats, "interested per connected call") };
}

/** Ends the test without a winner: everyone not called yet goes back to the campaign's agent; results are kept. */
export async function stopTest(userId: string, campaignId: string) {
  await campaignOf(userId, campaignId);
  await utcQuery(pool, `UPDATE campaign_variants SET status = 'stopped', updated_at = now() WHERE campaign_id = $1`, [campaignId]);
  await utcQuery(pool, `UPDATE contacts SET variant_id = NULL WHERE campaign_id = $1 AND attempts = 0 AND status = 'pending'`, [campaignId]);
  cache.delete(campaignId);
  return getVariants(userId, campaignId);
}

/** The winner takes every contact not finished yet; the other variants stop. */
export async function applyWinner(userId: string, campaignId: string, variantId: unknown) {
  await campaignOf(userId, campaignId);
  const id = String(variantId ?? "");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('cal12:' || $1))`, [campaignId]);
    const { rowCount } = await utcQuery(client, `UPDATE campaign_variants SET status = 'winner', updated_at = now() WHERE id = $1 AND campaign_id = $2`, [id, campaignId]);
    if (!rowCount) throw new VariantError(404, "Variant not found");
    await utcQuery(client, `UPDATE campaign_variants SET status = 'stopped', updated_at = now() WHERE campaign_id = $1 AND id <> $2`, [campaignId, id]);
    const moved = await utcQuery(client,
      `UPDATE contacts SET variant_id = $2 WHERE campaign_id = $1 AND status IN ('pending', 'in_progress') AND variant_id IS DISTINCT FROM $2::varchar`, [campaignId, id]);
    await client.query("COMMIT");
    cache.delete(campaignId);
    return { moved: moved.rowCount ?? 0 };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
