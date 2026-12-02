/**
 * A campaign's contacts: adding them (from a CSV or one typed in) and removing one.
 *
 * Every added contact goes through the same checks: a number Excel broke ("9.23E+11") is never added, numbers on a
 * do-not-call list are left out (CAL-01), the plan's contacts-per-campaign limit applies, and consent / time zone
 * columns go onto the person (CAL-02).
 */
import type { Campaign } from "@shared/schema";
import { EXCEL_PHONE_HELP, isExcelScientificPhone, normalizePhone } from "@shared/contact-import";
import { pool } from "../db";
import { storage } from "../storage";
import { contactUploadService, type ParsedContact } from "./contact-upload-service";
import { phoneMatchKey } from "../calling/compliance";
import { dncKeysAmong } from "../calling/dnc";
import { getCallingRules } from "../calling/settings";
import { applyImportedCompliance } from "../calling/consent";

export class CampaignContactError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** While a campaign is dialling, its contact list stays as it is. */
const LIVE_STATUSES = new Set(["running", "starting", "queued", "in-progress", "in_progress"]);
/** Call states that mean the person is on the line (or being rung) right now. */
const ON_A_CALL = ["initiated", "connecting", "ringing", "in-progress", "in_progress", "answered", "active", "dialing"];

/** Adds parsed contacts to a campaign through the shared checks. Throws PlanLimitExceededError over the plan limit. */
export async function addContactsToCampaign(campaign: Campaign, parsedRows: ParsedContact[]) {
  const user = await storage.getUser(campaign.userId!);
  if (!user) throw new CampaignContactError(404, "User not found");
  const plan = await storage.getPlanByName(user.planType || "free");
  if (!plan) throw new CampaignContactError(500, "Plan configuration not found");

  // Numbers Excel turned into "9.23E+11" have lost digits: never added (they could only reach a wrong number).
  const usable = parsedRows.filter((c) => !isExcelScientificPhone(c.phone));
  const removedExcelPhones = parsedRows.length - usable.length;
  if (parsedRows.length && !usable.length) throw new CampaignContactError(400, EXCEL_PHONE_HELP);

  // CAL-01: numbers on a do-not-call list are removed before they reach the campaign.
  const callingRules = await getCallingRules(campaign.userId!);
  const dnc = await dncKeysAmong(campaign.userId!, usable.map((c) => c.phone), callingRules.platformDnc);
  const contacts = usable.filter((c) => !dnc.has(phoneMatchKey(c.phone) ?? ""));
  const removedDnc = usable.length - contacts.length;

  contactUploadService.validateContactsAgainstPlanLimit(contacts.length, campaign.totalContacts, plan.maxContactsPerCampaign, plan.displayName);
  const created = await contactUploadService.createContactsForCampaign(campaign.id, contacts, campaign.totalContacts);

  // CAL-02: consent basis / source / date / proof and time zone columns go onto the person.
  const complianceByPhone = new Map(contacts.filter((c) => c.compliance).map((c) => [c.phone, c.compliance!]));
  const consent = complianceByPhone.size
    ? await applyImportedCompliance(pool, campaign.userId!, created
        .filter((c) => complianceByPhone.has(c.phone))
        .map((c) => ({ globalContactId: c.globalContactId ?? null, data: complianceByPhone.get(c.phone)! })))
    : { updated: 0, invalid: [] as string[] };

  return { count: created.length, contacts: created, removedDnc, removedExcelPhones, consentUpdated: consent.updated, invalidComplianceValues: consent.invalid };
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** One contact typed in on the campaign page: the phone with its country code (e.g. +923001234567). */
export function typedContact(campaignId: string, body: Record<string, unknown>): ParsedContact {
  const raw = text(body.phone, 40);
  if (!raw) throw new CampaignContactError(400, "Enter a phone number");
  if (isExcelScientificPhone(raw)) throw new CampaignContactError(400, "Type the full phone number, e.g. +923001234567");
  // No default country: a typed number must carry its country code, so it can't be read as the wrong country.
  const phone = normalizePhone(raw, null);
  if (!phone) throw new CampaignContactError(400, "Enter a valid phone number with the country code, e.g. +923001234567");
  const email = text(body.email, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new CampaignContactError(400, "Enter a valid email address, or leave it empty");
  return {
    campaignId,
    firstName: text(body.firstName, 100) || "Unknown",
    lastName: text(body.lastName, 100),
    phone,
    email: email || null,
    customFields: null,
    status: "pending",
  };
}

/**
 * Removes a contact from a campaign. Not while the campaign is dialling, and not a contact that had a completed call
 * (removing it would also remove that call's history and recording). Its unfinished call rows go with it.
 */
export async function removeContactFromCampaign(campaign: Campaign, contactId: string): Promise<void> {
  if (LIVE_STATUSES.has(String(campaign.status))) {
    throw new CampaignContactError(409, "Pause or stop the campaign before removing contacts");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(`SELECT id FROM contacts WHERE id = $1 AND campaign_id = $2 FOR UPDATE`, [contactId, campaign.id]);
    if (!rows[0]) throw new CampaignContactError(404, "Contact not found in this campaign");
    const { rows: callRows } = await client.query(`SELECT status FROM calls WHERE contact_id = $1`, [contactId]);
    const statuses = callRows.map((r: { status: string | null }) => String(r.status));
    if (statuses.includes("completed")) throw new CampaignContactError(409, "This contact was already called; it is kept with its call history");
    if (statuses.some((st) => ON_A_CALL.includes(st))) throw new CampaignContactError(409, "This contact is on a call right now; try again when it ends");
    // SIP call logs keep their history without the link; flow_executions rows (no FK) go with the calls they ran in.
    await client.query(`UPDATE sip_calls SET contact_id = NULL WHERE contact_id = $1`, [contactId]);
    await client.query(`DELETE FROM flow_executions WHERE call_id IN (SELECT id FROM calls WHERE contact_id = $1)`, [contactId]);
    await client.query(`DELETE FROM calls WHERE contact_id = $1`, [contactId]);
    await client.query(`DELETE FROM contacts WHERE id = $1`, [contactId]);
    await client.query(`UPDATE campaigns SET total_contacts = GREATEST(coalesce(total_contacts, 0) - 1, 0) WHERE id = $1`, [campaign.id]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
