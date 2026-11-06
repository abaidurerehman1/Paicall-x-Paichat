/** CAL-10: live calls and warm transfer — settings and the pure parts (unit-tested in server/tests/cal09-12.test.ts). */

export interface WarmTransferSettings {
  /** The AI's "transfer" goes to an available team member first (with a summary), instead of a fixed number. */
  enabled: boolean;
  /** How long team members ring before the AI tells the caller and books a callback. */
  ringSeconds: number;
  /** Team members rung at the same time (the first to press 1 gets the call). */
  maxReps: number;
  /** When nobody answers, the callback is booked this long after the call. */
  callbackAfterMinutes: number;
}
export interface LiveCallSettings { warmTransfer: WarmTransferSettings }

export const DEFAULT_LIVE_SETTINGS: LiveCallSettings = {
  warmTransfer: { enabled: false, ringSeconds: 30, maxReps: 3, callbackAfterMinutes: 60 },
};

export class LiveSettingsError extends Error {}

const int = (v: unknown, fallback: number, what: string, min: number, max: number) => {
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new LiveSettingsError(`${what}: a whole number from ${min} to ${max}`);
  return n;
};

export function normalizeLiveSettings(raw: unknown, base: LiveCallSettings = DEFAULT_LIVE_SETTINGS): LiveCallSettings {
  const w = ((raw as any)?.warmTransfer ?? {}) as Record<string, unknown>;
  const b = base.warmTransfer;
  return {
    warmTransfer: {
      enabled: typeof w.enabled === "boolean" ? w.enabled : b.enabled,
      ringSeconds: int(w.ringSeconds, b.ringSeconds, "Ring team members for (seconds)", 10, 60),
      maxReps: int(w.maxReps, b.maxReps, "Team members rung at once", 1, 5),
      callbackAfterMinutes: int(w.callbackAfterMinutes, b.callbackAfterMinutes, "Callback after (minutes)", 10, 7 * 24 * 60),
    },
  };
}

/** A sales rep as INB-07 routing knows them, with their phone (INB-08 alert settings). */
export interface TransferCandidate { id: string; name: string; phone: string | null; active: boolean; away: boolean; availableNow: boolean; openLeads: number }

/**
 * Who to ring: active, not away, within working hours, with a phone, not on another transfer — fewest open
 * leads first, up to `max`. `onlyRepId` (a supervisor's choice) skips the working-hours check.
 */
export function pickReps(reps: TransferCandidate[], busy: Set<string>, max: number, onlyRepId?: string | null): TransferCandidate[] {
  if (onlyRepId) return reps.filter((r) => r.id === onlyRepId && r.phone && r.active);
  return reps
    .filter((r) => r.active && !r.away && r.availableNow && r.phone && !busy.has(r.id))
    .sort((a, b) => a.openLeads - b.openLeads || a.name.localeCompare(b.name))
    .slice(0, max);
}

/** What the team member hears before pressing 1. */
export function spokenSummary(summary: string, prospectName: string | null): string {
  const who = prospectName?.trim() || "the caller";
  return `Incoming transfer from your AI assistant. ${summary.trim()} Press 1 to talk to ${who} now.`;
}

/** A summary without AI: who, which campaign, and the caller's last words. */
export function fallbackSummary(p: { prospectName: string | null; campaignName: string | null; transcript: Array<{ role: string; text: string }> }): string {
  const who = p.prospectName?.trim() || "A caller";
  const from = p.campaignName ? ` from the ${p.campaignName} campaign` : "";
  const last = [...p.transcript].reverse().find((t) => t.role === "user" && t.text.trim());
  const said = last ? ` Their last words: "${last.text.trim().slice(0, 160)}".` : "";
  return `${who}${from} asked to speak with a person.${said}`;
}
