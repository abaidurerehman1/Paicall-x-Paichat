/**
 * A campaign with a calling schedule starts on its own.
 *
 * Saving a campaign that hasn't started with its schedule on makes it "scheduled", due when its calling window
 * next opens (now, when it is open). The scheduler (CampaignScheduler / the BullMQ scheduler worker) starts
 * scheduled campaigns that are due and have contacts, so nobody has to press Start. Turning the schedule off
 * puts it back to "pending" (started by hand). "Start now" still works on a scheduled campaign.
 */
import type { Campaign } from "@shared/schema";
import { CampaignScheduler } from "./campaign-scheduler";

/** Statuses of a campaign that hasn't started yet. */
const NOT_STARTED = new Set(["pending", "draft", "scheduled"]);

type ScheduleFields = Pick<Campaign,
  "status" | "scheduledFor" | "scheduleEnabled" | "scheduleTimeStart" | "scheduleTimeEnd" | "scheduleDays" | "scheduleTimezone">;

/**
 * The status / start time a not-yet-started campaign gets from its schedule (nothing to change: {}).
 * `explicitStart` is a start date the user chose themselves; it wins over the next window.
 */
export function autoStartFields(c: ScheduleFields, explicitStart?: Date | null): { status?: string; scheduledFor?: Date | null } {
  if (!NOT_STARTED.has(String(c.status))) return {};
  if (c.scheduleEnabled) {
    const at = explicitStart ?? CampaignScheduler.getNextCallWindow(c as Campaign) ?? new Date();
    return { status: "scheduled", scheduledFor: at };
  }
  // Schedule switched off: no longer starts on its own (a campaign scheduled only by a start date keeps it).
  if (c.status === "scheduled" && !explicitStart) return { status: "pending", scheduledFor: null };
  return {};
}
