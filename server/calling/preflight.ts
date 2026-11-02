/**
 * CAL-01 / CAL-02: what a campaign's contact list looks like before launch: how many are on a
 * DNC list, opted out, or lack a consent basis, and what the consent policy does about it.
 */
import { pool } from "../db";
import { locatePhone } from "@shared/phone-timezone";
import { phoneMatchKey } from "./compliance";
import { dncKeysAmong } from "./dnc";
import { getWorkspaceCallingContext } from "./settings";
import { utcQuery } from "../utils/utc-query";

export type CampaignPreflight = {
  total: number;
  toCall: number;
  onDnc: number;
  optedOut: number;
  missingConsent: number;
  unknownLocation: number;
  skipped: number;
  consentPolicy: "off" | "warn" | "block";
  /** True when the policy stops the launch. */
  blocked: boolean;
  warnings: string[];
};

export async function campaignPreflight(userId: string, campaignId: string): Promise<CampaignPreflight> {
  const ws = await getWorkspaceCallingContext(userId);
  const { rows } = await utcQuery(pool,
    `SELECT c.id, c.phone, c.status, g.consent -> 'call' AS call, g.timezone
     FROM contacts c LEFT JOIN global_contacts g ON g.id = c.global_contact_id
     WHERE c.campaign_id = $1`,
    [campaignId],
  );
  const open = rows.filter((r: any) => !["completed", "skipped"].includes(r.status));
  const dnc = await dncKeysAmong(userId, open.map((r: any) => r.phone), ws.rules.platformDnc);

  let onDnc = 0, optedOut = 0, missingConsent = 0, unknownLocation = 0;
  for (const r of open) {
    const key = phoneMatchKey(r.phone);
    if (key && dnc.has(key)) { onDnc++; continue; }
    if (r.call?.status === "denied") { optedOut++; continue; }
    if (!(r.call?.status === "granted" && r.call?.basis)) missingConsent++;
    if (!r.timezone && locatePhone(r.phone, ws.country).zones.length === 0) unknownLocation++;
  }

  const policy = ws.rules.consentPolicy;
  const blocked = policy === "block" && missingConsent > 0;
  const warnings: string[] = [];
  if (onDnc) warnings.push(`${onDnc} contact${onDnc === 1 ? " is" : "s are"} on a do-not-call list and will not be called.`);
  if (optedOut) warnings.push(`${optedOut} contact${optedOut === 1 ? " has" : "s have"} opted out of calls and will not be called.`);
  if (missingConsent && policy !== "off") {
    warnings.push(policy === "block"
      ? `${missingConsent} contact${missingConsent === 1 ? " has" : "s have"} no consent basis. Your calling rules block calls without one: add consent or change the policy.`
      : `${missingConsent} contact${missingConsent === 1 ? " has" : "s have"} no consent basis recorded.`);
  }
  if (unknownLocation && ws.rules.localHours) {
    warnings.push(`${unknownLocation} number${unknownLocation === 1 ? "" : "s"} could not be placed in a time zone (no country code). Their hours follow the campaign's time zone.`);
  }
  return {
    total: rows.length,
    toCall: open.length - onDnc - optedOut - (policy === "block" ? missingConsent : 0),
    onDnc, optedOut, missingConsent, unknownLocation,
    skipped: rows.length - open.length - rows.filter((r: any) => r.status === "completed").length,
    consentPolicy: policy,
    blocked,
    warnings,
  };
}
