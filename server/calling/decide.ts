/**
 * CAL-01 / CAL-02: may this number be dialed now? Pure function over data loaded by
 * compliance.ts, so every rule can be unit tested.
 *
 * Order: DNC → opt-out / consent → frequency cap → calling hours. Blocked means never dial
 * (until something changes); deferred means dial later, from retryAt.
 *
 * Test calls (the owner trying an agent on a number they type) only get the DNC check.
 */
import type { CallingRules } from "./settings";
import { nextAllowedFor, allowedFor, type CallingWindow, type WindowConstraint } from "./window";

export type DialPurpose = "campaign" | "automation" | "test" | "lead_response" | "callback"; // callback: CAL-08
export type ComplianceReason = "dnc" | "no_consent" | "frequency_cap" | "outside_hours"
  // CAL-05 / CAL-06: the campaign's own retry and pacing rules (server/campaign-dialing/service.ts)
  | "attempts_used" | "campaign_limit";

export type DialDecision =
  | { allowed: true }
  | { allowed: false; decision: "blocked"; reason: ComplianceReason; detail: string }
  | { allowed: false; decision: "deferred"; reason: ComplianceReason; detail: string; retryAt: Date };

export type CampaignSchedule = {
  scheduleEnabled: boolean;
  scheduleDays: string[] | null;
  scheduleTimeStart: string | null;
  scheduleTimeEnd: string | null;
  scheduleTimezone: string | null;
};

export type DialFacts = {
  purpose: DialPurpose;
  now: Date;
  rules: CallingRules;
  /** On the workspace list, or the platform list when the workspace honours it. */
  dnc: { source: string; reason: string | null } | null;
  /** global_contacts.consent.call, when the number belongs to a known person. */
  consent: { status?: string; basis?: string } | null;
  /** Times of earlier dials to this number in the last 7 days. */
  recentAttempts: Date[];
  /** Zones the contact may be in (set on the contact, or from the phone number). Empty = unknown. */
  contactZones: string[];
  /** Where the contact's zones came from, for messages. */
  country: string | null;
  countryRule: { name: string; window: CallingWindow } | null;
  campaign: CampaignSchedule | null;
};

const DAY_INDEX: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
const DAY_MS = 24 * 60 * 60_000;

export function campaignWindow(c: CampaignSchedule | null): CallingWindow | null {
  if (!c?.scheduleEnabled || !c.scheduleTimeStart || !c.scheduleTimeEnd) return null;
  const days = (c.scheduleDays?.length ? c.scheduleDays : Object.keys(DAY_INDEX))
    .map((d) => DAY_INDEX[d.toLowerCase()])
    .filter((d) => d !== undefined);
  return { days, start: c.scheduleTimeStart, end: c.scheduleTimeEnd };
}

/** The calling-hours constraints that apply to this dial (none when hours don't apply). */
export function hourConstraints(f: DialFacts): WindowConstraint[] {
  const out: WindowConstraint[] = [];
  const cw = campaignWindow(f.campaign);
  if (cw) {
    // In the contact's own time when known and enabled; otherwise in the campaign's zone, as before.
    const zones = f.rules.localHours && f.contactZones.length ? f.contactZones : [f.campaign?.scheduleTimezone || "America/New_York"];
    out.push({ zones, window: cw });
  }
  if (f.rules.countryRules && f.countryRule && f.contactZones.length) {
    out.push({ zones: f.contactZones, window: f.countryRule.window });
  }
  return out;
}

export function decideDial(f: DialFacts): DialDecision {
  if (f.dnc) {
    return { allowed: false, decision: "blocked", reason: "dnc", detail: `On the do-not-call list (${f.dnc.source}${f.dnc.reason ? `: ${f.dnc.reason}` : ""})` };
  }
  if (f.purpose === "test") return { allowed: true };

  if (f.consent?.status === "denied") {
    return { allowed: false, decision: "blocked", reason: "no_consent", detail: "The contact opted out of calls" };
  }
  if (f.rules.consentPolicy === "block" && !(f.consent?.status === "granted" && f.consent.basis)) {
    return { allowed: false, decision: "blocked", reason: "no_consent", detail: "No consent basis recorded for calls" };
  }

  const { perDay, perWeek } = f.rules.frequencyCap;
  const inLast = (ms: number) => f.recentAttempts.filter((t) => f.now.getTime() - t.getTime() < ms).sort((a, b) => a.getTime() - b.getTime());
  for (const [limit, span, label] of [[perDay, DAY_MS, "day"], [perWeek, 7 * DAY_MS, "week"]] as const) {
    if (!limit) continue;
    const recent = inLast(span);
    if (recent.length >= limit) {
      // The oldest attempt that has to age out before one more call fits under the cap.
      const retryAt = new Date(recent[recent.length - limit].getTime() + span);
      return { allowed: false, decision: "deferred", reason: "frequency_cap", detail: `Call cap reached (${limit} per ${label})`, retryAt };
    }
  }

  const constraints = hourConstraints(f);
  if (constraints.length && !allowedFor(f.now, constraints)) {
    const where = f.contactZones.length ? `${f.contactZones.join(" / ")}${f.country ? `, ${f.country}` : ""}` : "the campaign's time zone";
    const retryAt = nextAllowedFor(f.now, constraints);
    if (!retryAt) {
      return { allowed: false, decision: "blocked", reason: "outside_hours", detail: `No allowed calling time in the next 15 days (${where})` };
    }
    return { allowed: false, decision: "deferred", reason: "outside_hours", detail: `Outside calling hours in the contact's time (${where})`, retryAt };
  }
  return { allowed: true };
}
