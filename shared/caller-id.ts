/**
 * CAL-13: caller IDs for a campaign — a pool of numbers it rotates through, local presence (the number closest to
 * the contact's own), and number health (answer rate per number; a number answering at less than half the
 * account's average is flagged, it may carry a spam label). Pure; unit-tested in server/tests/cal13-agt05-06-fin07.test.ts.
 */
import { callingCodeOf, countryForDigits } from "./phone-timezone";

export interface NumberPool {
  /** Rotate through the pool instead of always calling from the campaign's number. */
  enabled: boolean;
  numberIds: string[];
  /** Prefer the number that shares the contact's country and area code. */
  localPresence: boolean;
  /** Leave out numbers flagged for a low answer rate (unless every number is flagged). */
  skipFlagged: boolean;
}

export const DEFAULT_POOL: NumberPool = { enabled: false, numberIds: [], localPresence: true, skipFlagged: true };
export const MAX_POOL = 50;

export class PoolInputError extends Error {}

export function normalizePool(raw: unknown, base: NumberPool = DEFAULT_POOL): NumberPool {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  let numberIds = base.numberIds;
  if (r.numberIds !== undefined) {
    if (!Array.isArray(r.numberIds) || r.numberIds.some((x: unknown) => typeof x !== "string" || !x)) throw new PoolInputError("Numbers: a list of the account's numbers");
    numberIds = [...new Set(r.numberIds as string[])];
  }
  if (numberIds.length > MAX_POOL) throw new PoolInputError(`A pool has at most ${MAX_POOL} numbers`);
  const enabled = typeof r.enabled === "boolean" ? r.enabled : base.enabled;
  if (enabled && numberIds.length < 2) throw new PoolInputError("Choose at least 2 numbers to rotate");
  return {
    enabled, numberIds,
    localPresence: typeof r.localPresence === "boolean" ? r.localPresence : base.localPresence,
    skipFlagged: typeof r.skipFlagged === "boolean" ? r.skipFlagged : base.skipFlagged,
  };
}

const digits = (p: string | null | undefined) => String(p ?? "").replace(/\D/g, "");

/**
 * How "local" a number is for a contact: 0 in another country; otherwise 1 + the digits they share after the
 * country code (so +1 212… calling +1 212… beats +1 646…, and +971 4… calling a Dubai landline beats +971 2…).
 */
export function localScore(contactPhone: string, numberPhone: string): number {
  const a = digits(contactPhone), b = digits(numberPhone);
  const ca = countryForDigits(a), cb = countryForDigits(b);
  if (!ca || !cb || ca !== cb) return 0;
  const cc = (callingCodeOf(ca) ?? "").length;
  let shared = 0;
  while (cc + shared < Math.min(a.length, b.length) && a[cc + shared] === b[cc + shared]) shared++;
  return 1 + shared;
}

export interface PoolNumber { id: string; phone: string; today: number; flagged: boolean }
export interface PickOptions { localPresence: boolean; skipFlagged: boolean; perDayCap: number | null }

/**
 * The number to call `contactPhone` from: numbers under the daily cap; flagged ones left out while others remain;
 * with local presence, the most local of them; then the least used today; ties go round-robin from `cursor`.
 * Null when every number is at its daily cap.
 */
export function pickNumber(pool: PoolNumber[], contactPhone: string, o: PickOptions, cursor = 0): { number: PoolNumber; local: boolean } | null {
  let options = pool.filter((n) => o.perDayCap === null || n.today < o.perDayCap);
  if (!options.length) return null;
  if (o.skipFlagged && options.some((n) => !n.flagged)) options = options.filter((n) => !n.flagged);
  let local = false;
  if (o.localPresence) {
    const scored = options.map((n) => ({ n, s: localScore(contactPhone, n.phone) }));
    const best = Math.max(...scored.map((x) => x.s));
    if (best > 0) {
      options = scored.filter((x) => x.s === best).map((x) => x.n);
      local = true;
    }
  }
  const least = Math.min(...options.map((n) => n.today));
  const tied = options.filter((n) => n.today === least);
  return { number: tied[((cursor % tied.length) + tied.length) % tied.length], local };
}

// ── Number health ────────────────────────────────────────────────────────────────────

export interface NumberStats { phone: string; dialed: number; answered: number }
export interface NumberHealth extends NumberStats { rate: number | null; averageRate: number | null; flagged: boolean; reason: string | null }

/** Calls a number needs in the window before its answer rate is judged. */
export const MIN_CALLS = 20;
/** Flagged when its answer rate is below this share of the account's average ("drops more than 50%"). */
export const FLAG_RATIO = 0.5;

const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * Answer rate per number against the account's average over the same window (numbers with enough calls). A
 * number with at least MIN_CALLS calls answering at less than half the average is flagged.
 */
export function numberHealth(stats: NumberStats[], minCalls = MIN_CALLS): NumberHealth[] {
  const judged = stats.filter((s) => s.dialed >= minCalls);
  const dialed = judged.reduce((a, s) => a + s.dialed, 0);
  const average = dialed ? judged.reduce((a, s) => a + s.answered, 0) / dialed : null;
  return stats.map((s) => {
    const rate = s.dialed ? s.answered / s.dialed : null;
    const enough = s.dialed >= minCalls && judged.length >= 2;
    const flagged = enough && average !== null && average > 0 && rate !== null && rate < average * FLAG_RATIO;
    return {
      ...s, rate, averageRate: average, flagged,
      reason: flagged ? `Answer rate ${pct(rate!)} vs ${pct(average!)} average: more than 50% lower, the number may be labelled as spam` : null,
    };
  });
}

/** What to do about caller-ID registration, by the number's country. */
export function callerIdGuidance(country: string | null): string {
  switch ((country ?? "").toUpperCase()) {
    case "US":
    case "CA":
      return "Register the number for STIR/SHAKEN attestation and branded caller ID (Twilio: Trust Hub → SHAKEN/STIR and Voice Integrity; Plivo: numbers bought from Plivo are signed). Register business details with the free caller registry (freecallerregistry.com) to reduce spam labels.";
    case "GB":
      return "Use numbers the business holds and present a CLI that can be called back (Ofcom rules). Spread volume over several numbers.";
    case "AE":
      return "Outbound business calling needs numbers registered to the company with the operator (TDRA rules). Keep to the allowed calling hours.";
    case "IN":
      return "Telemarketing calls need DLT registration and the 140-series / registered headers (TRAI rules).";
    default:
      return "Use numbers registered to the business, present a number people can call back, and spread volume over several numbers.";
  }
}
