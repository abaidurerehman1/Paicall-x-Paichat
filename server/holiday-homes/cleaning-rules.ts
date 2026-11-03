/**
 * HHO-15: what staff must do before a turnover clean counts as done — send photos of the finished
 * property (Properties → Turnovers → photos required, default 2). Checked when staff tap Done on
 * WhatsApp / SMS, their task link or the staff app; the office can still complete it by hand.
 */
import type { TaskView } from "../tasks/service";
import { getHolidayHomesSettings } from "./settings";

const isPhoto = (a: { mime?: string | null; name?: string | null }) => (a.mime ?? "").startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/i.test(a.name ?? "");

/** How many more photos the task needs before staff can finish it (0 = none, or not a turnover). */
export async function photosStillNeeded(userId: string, task: Pick<TaskView, "type" | "attachments">): Promise<number> {
  if (task.type !== "turnover") return 0;
  const required = (await getHolidayHomesSettings(userId)).turnoverTasks.photosRequired;
  return Math.max(0, required - task.attachments.filter(isPhoto).length);
}

export const photosMessage = (missing: number) =>
  `Almost there! Please send ${missing} more photo${missing === 1 ? "" : "s"} of the finished clean (just send ${missing === 1 ? "it" : "them"} here), then tap Done.`;
