/**
 * CAL-01 / CAL-02 for the engines that dial contact by contact (Plivo, Twilio + OpenAI).
 *
 *   gateQueuedContact()   right before a contact is dialed: the campaign's retry / pacing rules (CAL-05/06), then
 *                         DNC, consent, calling hours and the frequency cap. blocked → contacts.status "skipped"
 *                         ("failed" when its attempts are used), deferred → contacts.next_call_at (it stays "pending").
 *   dialableContacts()    the queue loaders' filter: not finished, not skipped, and due.
 *   nextDeferredAt()      the earliest postponed contact. A run that has only postponed contacts
 *                         left ends "waiting" (campaign stays running) and the scheduler starts
 *                         it again when one is due (campaign-scheduler dispatchDeferredContacts).
 */
import { and, eq, gt, isNull, lte, min, notInArray, or, sql } from "drizzle-orm";
import { db } from "../db";
import { contacts } from "@shared/schema";
import { checkDial, scheduleOf, type DialDecision } from "./compliance";
import type { CampaignSchedule } from "./decide";

/** Contact statuses that are never dialed again by a campaign run. */
export const FINAL_CONTACT_STATUSES = ["completed", "failed", "skipped"] as const;

/** Contacts a queue may pick up now. Pass includeInProgress for the start-of-run load (stuck rows are recovered there). */
export function dialableContacts(campaignId: string, opts: { includeInProgress?: boolean } = {}) {
  const excluded: string[] = [...FINAL_CONTACT_STATUSES];
  if (!opts.includeInProgress) excluded.push("in_progress");
  return and(
    eq(contacts.campaignId, campaignId),
    notInArray(contacts.status, excluded),
    or(isNull(contacts.nextCallAt), lte(contacts.nextCallAt, sql`now()`)),
  );
}

/** Earliest time a postponed contact of this campaign may be dialed, or null when none is waiting. */
export async function nextDeferredAt(campaignId: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: min(contacts.nextCallAt) })
    .from(contacts)
    .where(and(eq(contacts.campaignId, campaignId), eq(contacts.status, "pending"), gt(contacts.nextCallAt, sql`now()`)));
  return row?.at ? new Date(row.at) : null;
}

/**
 * Calls at once: whether a run may start another dial. Dials still being placed count too: a call only becomes
 * "active" once the provider has accepted it, and the dial runs in the background, so counting active calls alone
 * let a run with a limit of 1 dial every contact within a second.
 */
export function hasDialSlot(active: number, placing: number, maxConcurrent: number): boolean {
  return active + placing < Math.max(1, maxConcurrent || 1);
}

export type QueueContact = { id: string; phone: string; globalContactId?: string | null };
export type QueueContext = { userId: string; campaignId: string; schedule: CampaignSchedule };

export function queueContext(userId: string, campaign: { id: string } & Record<string, any>): QueueContext {
  return { userId, campaignId: campaign.id, schedule: scheduleOf(campaign) };
}

/**
 * Checks one contact right before dialing and records what happened on the contact.
 * Returns the decision; only `allowed` may be dialed.
 */
export async function gateQueuedContact(ctx: QueueContext, contact: QueueContact): Promise<DialDecision> {
  // CAL-05 / CAL-06 first (attempts, gap, pacing), so a contact held back by them is not counted as a dial attempt.
  const { campaignGate } = await import("../campaign-dialing/service");
  const own = await campaignGate(ctx.userId, ctx.campaignId, contact);
  if (!own.ok) {
    if (own.final) {
      await db.update(contacts).set({ status: "failed", nextCallAt: null }).where(eq(contacts.id, contact.id));
      return { allowed: false, decision: "blocked", reason: "attempts_used", detail: own.detail };
    }
    await db.update(contacts).set({ status: "pending", nextCallAt: own.retryAt }).where(eq(contacts.id, contact.id));
    return { allowed: false, decision: "deferred", reason: "campaign_limit", detail: own.detail, retryAt: own.retryAt };
  }
  const decision = await checkDial({
    userId: ctx.userId,
    purpose: "campaign",
    phone: contact.phone,
    campaignId: ctx.campaignId,
    contactId: contact.id,
    globalContactId: contact.globalContactId ?? null,
    campaign: ctx.schedule,
  });
  if (decision.allowed) {
    await db.update(contacts).set({ nextCallAt: null }).where(and(eq(contacts.id, contact.id), sql`${contacts.nextCallAt} IS NOT NULL`));
  } else if (decision.decision === "blocked") {
    await db.update(contacts).set({ status: "skipped", nextCallAt: null }).where(eq(contacts.id, contact.id));
  } else {
    await db.update(contacts).set({ status: "pending", nextCallAt: decision.retryAt }).where(eq(contacts.id, contact.id));
  }
  return decision;
}
