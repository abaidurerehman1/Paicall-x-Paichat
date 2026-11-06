/**
 * CAL-05 / CAL-06: a campaign's dialling rules — when an unanswered contact is tried again, and how fast the
 * campaign may dial (calls at once, per hour, per day, per caller ID per day; the workspace's fair share). Pure;
 * unit-tested in server/tests/cal03-06.test.ts. Applied by server/campaign-dialing/service.ts.
 */

/** What a finished call did, whatever the engine called it. */
export const CALL_RESULTS = ["answered", "no_answer", "busy", "voicemail", "failed"] as const;
export type CallResult = (typeof CALL_RESULTS)[number];
export const CALL_RESULT_LABEL: Record<CallResult, string> = {
  answered: "Answered", no_answer: "No answer", busy: "Busy", voicemail: "Voicemail", failed: "Failed",
};
/** Results a campaign may retry (an answered call is never retried: its outcome decides what's next, CAL-07). */
export const RETRYABLE: CallResult[] = ["no_answer", "busy", "voicemail", "failed"];

export interface RetryRules {
  /** Calls per contact in this campaign, the first one included (1 = no retries). */
  maxAttempts: number;
  /** Minimum time between two calls to the same contact. */
  minGapMinutes: number;
  retryOn: CallResult[];
  /** Each retry lands later in the day than the previous call (people reachable at other times). */
  rotateTimeOfDay: boolean;
}

export interface PacingRules {
  maxConcurrent: number;
  perHour: number | null;
  perDay: number | null;
  perCallerIdPerDay: number | null;
}

export interface DialRules { retry: RetryRules; pacing: PacingRules }

export const DEFAULT_DIAL_RULES: DialRules = {
  retry: { maxAttempts: 1, minGapMinutes: 240, retryOn: ["no_answer", "busy"], rotateTimeOfDay: true },
  pacing: { maxConcurrent: 5, perHour: null, perDay: null, perCallerIdPerDay: null },
};

/** What the plan allows (null = the platform default). */
export interface PlanDialCaps { maxConcurrent: number; maxPerDay: number | null }
export const PLATFORM_CAPS: PlanDialCaps = { maxConcurrent: 20, maxPerDay: null };

export class DialRulesInputError extends Error {}

const int = (v: unknown, what: string, min: number, max: number): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new DialRulesInputError(`${what}: a whole number from ${min} to ${max}`);
  return n;
};
const optInt = (v: unknown, what: string, min: number, max: number): number | null =>
  v === null || v === "" ? null : int(v, what, min, max);

export function normalizeDialRules(raw: unknown, caps: PlanDialCaps = PLATFORM_CAPS, base: DialRules = DEFAULT_DIAL_RULES): DialRules {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const rr = r.retry && typeof r.retry === "object" ? r.retry : {};
  const pr = r.pacing && typeof r.pacing === "object" ? r.pacing : {};
  let retryOn = base.retry.retryOn;
  if (rr.retryOn !== undefined) {
    if (!Array.isArray(rr.retryOn) || rr.retryOn.some((x: unknown) => !(RETRYABLE as readonly unknown[]).includes(x))) {
      throw new DialRulesInputError(`Retry on: any of ${RETRYABLE.join(", ")}`);
    }
    retryOn = [...new Set(rr.retryOn as CallResult[])];
  }
  const retry: RetryRules = {
    maxAttempts: rr.maxAttempts === undefined ? base.retry.maxAttempts : int(rr.maxAttempts, "Attempts per contact", 1, 10),
    minGapMinutes: rr.minGapMinutes === undefined ? base.retry.minGapMinutes : int(rr.minGapMinutes, "Time between attempts (minutes)", 10, 7 * 24 * 60),
    retryOn,
    rotateTimeOfDay: typeof rr.rotateTimeOfDay === "boolean" ? rr.rotateTimeOfDay : base.retry.rotateTimeOfDay,
  };
  const pacing: PacingRules = {
    maxConcurrent: pr.maxConcurrent === undefined ? Math.min(base.pacing.maxConcurrent, caps.maxConcurrent) : int(pr.maxConcurrent, "Calls at once", 1, 500),
    perHour: pr.perHour === undefined ? base.pacing.perHour : optInt(pr.perHour, "Calls per hour", 1, 100_000),
    perDay: pr.perDay === undefined ? base.pacing.perDay : optInt(pr.perDay, "Calls per day", 1, 1_000_000),
    perCallerIdPerDay: pr.perCallerIdPerDay === undefined ? base.pacing.perCallerIdPerDay : optInt(pr.perCallerIdPerDay, "Calls per caller ID per day", 1, 100_000),
  };
  if (pacing.maxConcurrent > caps.maxConcurrent) throw new DialRulesInputError(`Your plan allows up to ${caps.maxConcurrent} calls at once`);
  if (caps.maxPerDay !== null && (pacing.perDay ?? Infinity) > caps.maxPerDay) {
    throw new DialRulesInputError(`Your plan allows up to ${caps.maxPerDay.toLocaleString("en-US")} calls per day per campaign`);
  }
  return { retry, pacing };
}

// ── CAL-05: after a call ─────────────────────────────────────────────────────────────

const LIVE = ["pending", "queued", "initiated", "connecting", "ringing", "in-progress", "in_progress", "answered", "active", "dialing"];

/** The result of a finished call from its status (and the engine's answering-machine flag); null while it is live. */
export function callResultOf(status: string | null | undefined, meta: Record<string, any> | null = null, durationSeconds: number | null = null): CallResult | null {
  const s = String(status ?? "").toLowerCase().replace(/\s+/g, "-");
  if (!s || LIVE.includes(s)) return null;
  const machine = String(meta?.answeredBy ?? meta?.answered_by ?? meta?.machineDetection ?? meta?.amd_status ?? "").toLowerCase();
  if (/machine|voicemail|fax/.test(machine) || meta?.outcome === "voicemail_left" || /voicemail/.test(String(meta?.classification ?? ""))) return "voicemail";
  if (/^(no-answer|no_answer|noanswer|no-response|no_response|timeout|not-answered)$/.test(s)) return "no_answer";
  if (s === "busy") return "busy";
  if (/^(completed|connected|transferred|done|success)$/.test(s)) return durationSeconds === 0 ? "no_answer" : "answered";
  if (/^(failed|canceled|cancelled|error|rejected|declined|invalid)$/.test(s)) return "failed";
  return "failed";
}

export type AfterCall =
  | { kind: "final"; contactStatus: "completed" | "failed"; detail: string }
  | { kind: "retry"; retryAt: Date; detail: string };

const MIN = 60_000;

/**
 * What happens to the contact after attempt number `attempt` (1-based) ended with `result` at `endedAt`.
 * Retries are at least the gap after this call; with rotation each retry moves 90 minutes later in the day.
 */
export function afterCall(rules: RetryRules, attempt: number, result: CallResult, endedAt: Date): AfterCall {
  if (result === "answered") return { kind: "final", contactStatus: "completed", detail: "Answered" };
  if (!rules.retryOn.includes(result)) return { kind: "final", contactStatus: "failed", detail: `${result.replace("_", " ")}: not retried by this campaign` };
  if (attempt >= rules.maxAttempts) return { kind: "final", contactStatus: "failed", detail: `No more attempts (${attempt} of ${rules.maxAttempts})` };
  const shift = rules.rotateTimeOfDay ? attempt * 90 * MIN : 0;
  return { kind: "retry", retryAt: new Date(endedAt.getTime() + rules.minGapMinutes * MIN + shift), detail: `Retry ${attempt + 1} of ${rules.maxAttempts}` };
}

/** Before dialing a contact again: is it out of attempts, or too soon after the last call? */
export function retryGate(rules: RetryRules, attemptsSoFar: number, lastCallAt: Date | null, now: Date):
  | { ok: true } | { ok: false; final: true; detail: string } | { ok: false; final: false; retryAt: Date; detail: string } {
  if (attemptsSoFar >= rules.maxAttempts) return { ok: false, final: true, detail: `All ${rules.maxAttempts} attempts used` };
  if (lastCallAt && attemptsSoFar > 0) {
    const earliest = new Date(lastCallAt.getTime() + rules.minGapMinutes * MIN);
    if (earliest > now) return { ok: false, final: false, retryAt: earliest, detail: `Next attempt not before ${earliest.toISOString()}` };
  }
  return { ok: true };
}

// ── CAL-06: pacing ───────────────────────────────────────────────────────────────────

export interface PacingCounts {
  /** Live calls of this campaign now. */
  live: number;
  /** Calls started by this campaign in the last hour, and the oldest of them. */
  lastHour: number;
  oldestInLastHour: Date | null;
  /** Calls started by this campaign since midnight in its time zone. */
  today: number;
  /** Calls from this caller ID today (all campaigns of the workspace). */
  callerIdToday: number;
  /** Live calls of the whole workspace, and its share of the platform. */
  workspaceLive: number;
  workspaceMax: number;
}

export type PacingDecision =
  | { ok: true }
  | { ok: false; reason: "concurrency" | "workspace_share" | "hourly_cap" | "daily_cap" | "caller_id_cap"; retryAt: Date; detail: string; pauses: boolean };

/** Start of the next day in a time zone. */
export function nextDayStart(now: Date, timeZone: string): Date {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(now).map((x) => [x.type, x.value]));
  const sinceMidnight = (Number(p.hour) * 60 + Number(p.minute)) * MIN + now.getUTCSeconds() * 1000 + now.getUTCMilliseconds();
  return new Date(now.getTime() - sinceMidnight + 24 * 60 * MIN);
}

/** May this campaign start one more call now? The short waits (calls at once, fair share) retry in seconds. */
export function pacingDecision(p: PacingRules, c: PacingCounts, now: Date, timeZone: string): PacingDecision {
  if (p.perDay !== null && c.today >= p.perDay) {
    return { ok: false, reason: "daily_cap", retryAt: nextDayStart(now, timeZone), detail: `Daily cap reached (${p.perDay} calls); continues tomorrow`, pauses: true };
  }
  if (p.perCallerIdPerDay !== null && c.callerIdToday >= p.perCallerIdPerDay) {
    return { ok: false, reason: "caller_id_cap", retryAt: nextDayStart(now, timeZone), detail: `This caller ID made ${c.callerIdToday} calls today (limit ${p.perCallerIdPerDay}); continues tomorrow`, pauses: true };
  }
  if (p.perHour !== null && c.lastHour >= p.perHour) {
    const at = c.oldestInLastHour ? new Date(c.oldestInLastHour.getTime() + 60 * MIN) : new Date(now.getTime() + 60 * MIN);
    return { ok: false, reason: "hourly_cap", retryAt: at, detail: `Hourly cap reached (${p.perHour} calls)`, pauses: true };
  }
  if (c.live >= p.maxConcurrent) return { ok: false, reason: "concurrency", retryAt: new Date(now.getTime() + 20_000), detail: `${c.live} calls live (limit ${p.maxConcurrent})`, pauses: false };
  if (c.workspaceLive >= c.workspaceMax) {
    return { ok: false, reason: "workspace_share", retryAt: new Date(now.getTime() + 20_000), detail: `The workspace has ${c.workspaceLive} calls live (its share is ${c.workspaceMax})`, pauses: false };
  }
  return { ok: true };
}

/** How many contacts an ElevenLabs batch may take now (it dials a batch at its own pace, so batches are sliced). */
export function batchAllowance(p: PacingRules, c: PacingCounts): number {
  const room = [p.maxConcurrent - c.live, c.workspaceMax - c.workspaceLive];
  if (p.perDay !== null) room.push(p.perDay - c.today);
  if (p.perHour !== null) room.push(p.perHour - c.lastHour);
  if (p.perCallerIdPerDay !== null) room.push(p.perCallerIdPerDay - c.callerIdToday);
  return Math.max(0, Math.min(...room));
}

export const PACING_REASON_LABEL: Record<string, string> = {
  daily_cap: "Daily cap reached", hourly_cap: "Hourly cap reached", caller_id_cap: "Caller ID daily limit reached",
  concurrency: "At the calls-at-once limit", workspace_share: "Waiting for the workspace's fair share",
};
