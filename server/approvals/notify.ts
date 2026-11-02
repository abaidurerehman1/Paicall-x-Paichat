/**
 * PLT-07: telling people about approval requests.
 *   - dashboard notification for the owner (bell) and the Approvals page
 *   - email to the current approver with a one-tap link (/api/approvals/act/<token>)
 *   - WhatsApp reply buttons to the owner's approval number (messaging plugin, Meta).
 *     Meta only delivers free-form messages within 24 hours of the owner's last message to
 *     the business number; outside that window the email and dashboard still work.
 * Every channel is best effort: a failed channel never blocks the request.
 * A property owner approver (HHO-12) gets the email link and WhatsApp buttons on their own number.
 */
import { pool } from "../db";
import { NotificationService } from "../services/notification-service";
import { emailService } from "../services/email-service";
import { getDomain } from "../utils/domain";
import { importPlugin } from "../utils/plugin-import";
import type { Approver } from "@shared/schema";

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function contactOf(userId: string, approver: Approver): Promise<{ email: string | null; name: string | null }> {
  if (approver.type === "property_owner") {
    const { rows } = await pool.query(`SELECT email, name FROM property_owners WHERE id = $1 AND user_id = $2`, [approver.id, userId]);
    return rows[0] ?? { email: null, name: null };
  }
  if (approver.type === "team_member") {
    const { rows } = await pool.query(
      `SELECT tm.email, nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), '') AS name
       FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.id::text = $1 AND t.user_id = $2 AND tm.status = 'active'`,
      [approver.id, userId],
    );
    return rows[0] ?? { email: null, name: null };
  }
  const { rows } = await pool.query(`SELECT email, name FROM users WHERE id = $1`, [userId]);
  return rows[0] ?? { email: null, name: null };
}

function summary(r: any): string[] {
  const lines = [String(r.title)];
  if (r.reason) lines.push(String(r.reason));
  if (r.amount != null) lines.push(`Amount: ${Number(r.amount).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${r.currency ?? ""}`.trim());
  if (Array.isArray(r.options) && r.options.length) lines.push(`Options: ${r.options.map((o: { label: string }) => o.label).join(" / ")}`);
  return lines;
}

/** Notifies the approver at `index` (escalation order; none configured = the owner). */
export async function notifyApprovers(r: any, token: string, index: number) {
  const approver: Approver = (r.approvers ?? [])[index] ?? { type: "user", id: r.user_id };
  const link = `${getDomain().replace(/\/+$/, "")}/api/approvals/act/${token}`;
  const lines = summary(r);
  const tasks: Promise<unknown>[] = [];

  tasks.push(NotificationService.create({
    userId: r.user_id,
    type: "approval_request",
    title: index > 0 ? `Escalated: approval needed` : "Approval needed",
    message: lines.join(" · ").slice(0, 500),
    link: `/app/approvals?id=${r.id}`,
    priority: 1,
  }));

  tasks.push((async () => {
    const who = await contactOf(r.user_id, approver);
    if (!who.email) return;
    const html = `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto">
        <h2 style="margin:0 0 12px">Approval needed</h2>
        ${lines.map((l, i) => `<p style="margin:0 0 8px;${i === 0 ? "font-weight:bold" : ""}">${esc(l)}</p>`).join("")}
        <p style="margin:20px 0"><a href="${esc(link)}" style="background:#4f46e5;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none">Review and decide</a></p>
        <p style="color:#666;font-size:12px">Nothing runs until someone approves. If nobody answers in time, it goes to the next approver or the owner is told.</p>
      </div>`;
    const res = await emailService.sendEmail(who.email, `Approval needed: ${String(r.title).slice(0, 80)}`, html, undefined, { text: `${lines.join("\n")}\n\nDecide: ${link}` });
    if (!res.success) console.warn("[Approvals] approval email not sent:", res.error);
  })());

  if (approver.type === "user" || approver.type === "property_owner") {
    tasks.push((async () => {
      const { rows } = approver.type === "user"
        ? await pool.query(`SELECT approval_whatsapp AS phone FROM workspaces WHERE user_id = $1`, [r.user_id])
        : await pool.query(`SELECT phone FROM property_owners WHERE id = $1 AND user_id = $2`, [approver.id, r.user_id]);
      const to = rows[0]?.phone;
      if (!to) return;
      const { metaWhatsAppService } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
      if (typeof metaWhatsAppService?.sendButtons !== "function") return;
      const options: Array<{ id: string; label: string }> = Array.isArray(r.options) ? r.options : [];
      const body = `Approval needed\n\n${lines.join("\n")}`.slice(0, 1000);
      if (options.length > 2) {
        // Reply buttons hold at most 3 choices; longer option lists are decided from the link.
        await metaWhatsAppService.sendText(r.user_id, to, `${body}\n\nChoose here: ${link}`);
        return;
      }
      const buttons = options.length
        ? [...options.map((o) => ({ id: `apr:${r.id}:opt-${o.id}`, title: o.label })), { id: `apr:${r.id}:reject`, title: "Reject" }]
        : [{ id: `apr:${r.id}:approve`, title: "Approve" }, { id: `apr:${r.id}:reject`, title: "Reject" }];
      await metaWhatsAppService.sendButtons(r.user_id, to, body, buttons);
    })());
  }

  const results = await Promise.allSettled(tasks);
  for (const x of results) if (x.status === "rejected") console.warn("[Approvals] a notification channel failed:", x.reason?.message ?? x.reason);
}

export async function notifyOwner(userId: string, title: string, message: string, link: string) {
  await NotificationService.create({ userId, type: "approval_update", title: title.slice(0, 200), message: message.slice(0, 500), link, priority: 1 });
}
