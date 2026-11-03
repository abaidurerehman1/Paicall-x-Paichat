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

export async function alertCoordinator(userId: string, task: Pick<TaskView, "id" | "number">, title: string, message: string, data: Record<string, unknown> = {}) {
  await NotificationService.create({ userId, type: "task_problem", title: title.slice(0, 200), message: message.slice(0, 1000), link: `/app/tasks/${task.id}`, priority: 1, displayType: "both" });
  const settings = await getDispatchSettings(userId);
  const { rows } = await utcQuery(pool, `SELECT approval_whatsapp FROM workspaces WHERE user_id = $1`, [userId]);
  const phone = settings.coordinatorPhone ?? rows[0]?.approval_whatsapp ?? null;
  let via = "the app";
  if (phone) {
    try {
      const { metaWhatsAppService: wa } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
      await wa.sendText(userId, phone, `${title}\n${message}\n${getDomain().replace(/\/$/, "")}/app/tasks/${task.id}`);
      via = "the app and WhatsApp";
    } catch (e: any) {
      console.warn("[Escalation] coordinator WhatsApp not sent:", e?.message ?? e);
    }
  }
  await addEvent(userId, task.id, { kind: "escalation", message: `${title} — coordinator alerted on ${via}. ${message}`, data: { ...data, via } }, ESCALATION);
}
