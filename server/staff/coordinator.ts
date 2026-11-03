/**
 * OPS-03 / OPS-04: telling the coordinator (the person who runs the team) about a task that needs
 * them — a problem, a decline nobody could take over, no acceptance, overdue work, an unfinished
 * turnover before guests arrive. App notification (banner) + WhatsApp to the coordinator's number
 * (Staff → Dispatch, else the approvals number); recorded on the task as an escalation.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";
import { importPlugin } from "../utils/plugin-import";
import { NotificationService } from "../services/notification-service";
import { addEvent, type TaskActor, type TaskView } from "../tasks/service";
import { getDispatchSettings } from "./settings";

const ESCALATION: TaskActor = { type: "system", label: "Escalation" };

export type CoordinatorButton = { id: string; title: string };

/** The coordinator's WhatsApp number: Staff → Dispatch, else the approvals number (null when neither is set). */
export async function coordinatorPhone(userId: string): Promise<string | null> {
  const settings = await getDispatchSettings(userId);
  const { rows } = await utcQuery(pool, `SELECT approval_whatsapp FROM workspaces WHERE user_id = $1`, [userId]);
  return settings.coordinatorPhone ?? rows[0]?.approval_whatsapp ?? null;
}

/** `buttons` (at most 3, e.g. HHO-15 "Give to Rita") are offered on WhatsApp; the app notification links to the task. */
export async function alertCoordinator(userId: string, task: Pick<TaskView, "id" | "number">, title: string, message: string, data: Record<string, unknown> = {},
  buttons: CoordinatorButton[] = []) {
  await NotificationService.create({ userId, type: "task_problem", title: title.slice(0, 200), message: message.slice(0, 1000), link: `/app/tasks/${task.id}`, priority: 1, displayType: "both" });
  const phone = await coordinatorPhone(userId);
  let via = "the app";
  if (phone) {
    try {
      const { metaWhatsAppService: wa } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
      const text = `${title}\n${message}\n${getDomain().replace(/\/$/, "")}/app/tasks/${task.id}`;
      if (buttons.length) await wa.sendButtons(userId, phone, text.slice(0, 1000), buttons.slice(0, 3).map((b) => ({ id: b.id, title: b.title.slice(0, 20) })));
      else await wa.sendText(userId, phone, text);
      via = "the app and WhatsApp";
    } catch (e: any) {
      console.warn("[Escalation] coordinator WhatsApp not sent:", e?.message ?? e);
    }
  }
  await addEvent(userId, task.id, { kind: "escalation", message: `${title} — coordinator alerted on ${via}. ${message}`, data: { ...data, via } }, ESCALATION);
}
