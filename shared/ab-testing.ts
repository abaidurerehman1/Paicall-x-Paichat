/**
 * CAL-12: A/B variants of a campaign — another agent and/or script, each with a share of the contacts. Pure;
 * unit-tested in server/tests/cal09-12.test.ts. Applied by server/campaign-variants/.
 */

export const MAX_VARIANTS = 4;
export type VariantStatus = "active" | "stopped" | "winner";

export interface VariantInput {
  id?: string;
  name: string;
  agentId: string;
  firstMessage: string | null;
  instructions: string | null;
  weight: number;
}

export class VariantInputError extends Error {}

export function normalizeVariants(raw: unknown): VariantInput[] {
  if (!Array.isArray(raw)) throw new VariantInputError("Variants: a list");
  if (raw.length === 1 || raw.length > MAX_VARIANTS) throw new VariantInputError(`An A/B test has 2 to ${MAX_VARIANTS} variants (or none to switch it off)`);
  const out = raw.map((v: any, i): VariantInput => {
    const name = String(v?.name ?? "").trim().slice(0, 40) || String.fromCharCode(65 + i);
    const agentId = String(v?.agentId ?? "").trim();
    if (!agentId) throw new VariantInputError(`Variant ${name}: choose an agent`);
    const weight = Number(v?.weight);
    if (!Number.isInteger(weight) || weight < 1 || weight > 100) throw new VariantInputError(`Variant ${name}: share from 1 to 100`);
    const text = (x: unknown, max: number) => (x === null || x === undefined || String(x).trim() === "" ? null : String(x).trim().slice(0, max));
    return { id: v?.id ? String(v.id) : undefined, name, agentId, firstMessage: text(v?.firstMessage, 1000), instructions: text(v?.instructions, 4000), weight };
  });
  const names = new Set(out.map((v) => v.name.toLowerCase()));
  if (names.size !== out.length) throw new VariantInputError("Give each variant a different name");
  const same = new Set(out.map((v) => `${v.agentId}|${v.firstMessage ?? ""}|${v.instructions ?? ""}`));
  if (same.size !== out.length) throw new VariantInputError("Two variants are the same: change the agent, the first message or the script");
  return out;
}

/**
 * Which variant each of `n` new contacts gets, so that all contacts together follow the weights as closely as
 * possible (each new contact goes to the variant furthest below its share). Deterministic.
 */
export function assignByRatio(counts: Record<string, number>, weights: Record<string, number>, n: number): string[] {
  const ids = Object.keys(weights).filter((id) => weights[id] > 0);
  if (!ids.length) return [];
  const total = ids.reduce((s, id) => s + weights[id], 0);
  const c: Record<string, number> = Object.fromEntries(ids.map((id) => [id, counts[id] ?? 0]));
  let assigned = ids.reduce((s, id) => s + c[id], 0);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    assigned++;
    let best = ids[0], gap = -Infinity;
    for (const id of ids) {
      const g = (weights[id] / total) * assigned - c[id];
      if (g > gap + 1e-9) { best = id; gap = g; }
    }
    c[best]++;
    out.push(best);
  }
  return out;
}

// ── Results ──────────────────────────────────────────────────────────────────────────

/** Standard normal cumulative distribution (Abramowitz–Stegun 7.1.26, error < 1.5e-7). */
function normalCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Two-proportion z-test: k successes out of n trials in each group. p = two-sided p-value. */
export function twoProportionTest(a: { n: number; k: number }, b: { n: number; k: number }) {
  if (a.n === 0 || b.n === 0) return { z: 0, p: 1 };
  const pa = a.k / a.n, pb = b.k / b.n;
  const pooled = (a.k + b.k) / (a.n + b.n);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / a.n + 1 / b.n));
  if (se === 0) return { z: 0, p: 1 };
  const z = (pb - pa) / se;
  return { z, p: 2 * (1 - normalCdf(Math.abs(z))) };
}

/** Calls per variant to tell these two rates apart (95% confidence, 80% power). */
export function neededPerVariant(pa: number, pb: number): number | null {
  const d = Math.abs(pa - pb);
  if (d < 1e-9) return null;
  return Math.ceil(((1.96 + 0.8416) ** 2 * (pa * (1 - pa) + pb * (1 - pb))) / (d * d));
}

export interface VariantStats { id: string; name: string; trials: number; successes: number }

export type Verdict =
  | { kind: "no_data"; text: string }
  | { kind: "too_early"; text: string; leaderId: string | null; morePerVariant: number | null }
  | { kind: "no_difference"; text: string }
  | { kind: "winner"; text: string; leaderId: string; confidence: number };

const pct = (x: number) => `${(x * 100).toFixed(1).replace(/\.0$/, "")}%`;

/**
 * The hint shown with the results: the best variant against the runner-up on `metric` (successes per trial).
 * "Winner" at 95% confidence; with enough calls and still no difference, "no clear difference".
 */
export function abVerdict(stats: VariantStats[], metric = "success rate", minTrials = 30): Verdict {
  const usable = stats.filter((s) => s.trials > 0);
  if (usable.length < 2) return { kind: "no_data", text: "Results appear once each variant has calls." };
  const ranked = [...usable].sort((x, y) => y.successes / y.trials - x.successes / x.trials);
  const [best, next] = ranked;
  const pb = best.successes / best.trials, pn = next.successes / next.trials;
  const { p } = twoProportionTest({ n: next.trials, k: next.successes }, { n: best.trials, k: best.successes });
  if (best.trials >= minTrials && next.trials >= minTrials && p < 0.05 && pb > pn) {
    const confidence = Math.min(99.9, Math.floor((1 - p) * 1000) / 10);
    return { kind: "winner", leaderId: best.id, confidence, text: `${best.name} is better: ${pct(pb)} vs ${pct(pn)} ${metric} (${confidence}% confident).` };
  }
  const needed = neededPerVariant(pn, pb);
  const more = needed === null ? null : Math.max(0, needed - Math.min(best.trials, next.trials));
  if (needed !== null && more === 0 && best.trials >= minTrials) {
    return { kind: "no_difference", text: `No clear difference yet (${pct(pb)} vs ${pct(pn)} ${metric}).` };
  }
  if (needed === null && best.trials >= minTrials * 4 && next.trials >= minTrials * 4) {
    return { kind: "no_difference", text: `No difference between the variants (${pct(pb)} ${metric} each).` };
  }
  const lead = pb > pn ? `${best.name} leads (${pct(pb)} vs ${pct(pn)}), ` : "";
  const moreText = more !== null && more > 0 ? `about ${more.toLocaleString("en-US")} more calls per variant are needed to be sure` : "more calls are needed to be sure";
  return { kind: "too_early", leaderId: pb > pn ? best.id : null, morePerVariant: more, text: `Too early to tell: ${lead}${moreText}.` };
}
