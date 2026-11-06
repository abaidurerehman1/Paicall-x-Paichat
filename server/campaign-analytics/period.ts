/** CAL-11: which period the scheduled campaign report covers (pure; unit-tested). */
import { addDays, todayIn, zonedToUtc } from "../utils/zoned-time";

/** Reports go out from this hour, in the account's time zone. */
export const SEND_HOUR = 8;

/** The period due now (or null before 08:00 local): its key and [from, to) in UTC. */
export function duePeriod(frequency: "daily" | "weekly", zone: string, now = new Date()): { key: string; from: Date; to: Date; label: string } | null {
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", hourCycle: "h23" }).format(now));
  if (hour < SEND_HOUR) return null;
  const today = todayIn(zone, now);
  const start = (date: string) => zonedToUtc(date, "00:00", zone);
  if (frequency === "daily") {
    const day = addDays(today, -1);
    return { key: `D:${day}`, from: start(day), to: start(today), label: day };
  }
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  const thisMonday = addDays(today, -((dow + 6) % 7));
  const lastMonday = addDays(thisMonday, -7);
  return { key: `W:${lastMonday}`, from: start(lastMonday), to: start(thisMonday), label: `${lastMonday} to ${addDays(thisMonday, -1)}` };
}
