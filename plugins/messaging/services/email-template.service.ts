/**
 * Email templates an agent can send during a call.
 *
 * Core calls emailTemplateService.sendEmailByName(userId, templateName, to, variables, meta)
 * from both audio bridges. Sending goes through core's email service (Resend or SMTP, set up
 * by the platform admin), injected at registration.
 *
 * Variables: {{name}} in the subject and body is replaced; values are HTML-escaped in the
 * HTML body. Unknown variables become empty.
 */
import { query, queryOne } from "./db";
import { getCoreServices } from "./core-bridge";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VAR = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

export class EmailTemplateError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function templateRow(r: any) {
  return {
    id: r.id,
    name: r.name,
    subject: r.subject,
    htmlBody: r.html_body,
    textBody: r.text_body,
    variables: extractVariables(`${r.subject}\n${r.html_body}\n${r.text_body || ""}`),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function extractVariables(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(VAR)) out.add(m[1]);
  return [...out];
}

function escapeHtml(v: string) {
  return v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function render(text: string, vars: Record<string, unknown>, html: boolean): string {
  return text.replace(VAR, (_m, key: string) => {
    const v = vars[key];
    const s = v === undefined || v === null ? "" : String(v);
    return html ? escapeHtml(s) : s;
  });
}

function validate(input: any, partial = false) {
  const name = typeof input?.name === "string" ? input.name.trim() : undefined;
  const subject = typeof input?.subject === "string" ? input.subject.trim() : undefined;
  const htmlBody = typeof input?.htmlBody === "string" ? input.htmlBody : undefined;
  const textBody = typeof input?.textBody === "string" ? input.textBody : undefined;
  if (!partial || name !== undefined) {
    if (!name) throw new EmailTemplateError(400, "Enter a template name");
    if (!/^[\w .-]{1,100}$/.test(name)) throw new EmailTemplateError(400, "Template name: letters, numbers, spaces, - _ . only (max 100)");
  }
  if (!partial || subject !== undefined) {
    if (!subject) throw new EmailTemplateError(400, "Enter a subject");
    if (subject.length > 500) throw new EmailTemplateError(400, "Subject is too long");
  }
  if (!partial || htmlBody !== undefined) {
    if (!htmlBody?.trim()) throw new EmailTemplateError(400, "Enter the email body");
    if (htmlBody.length > 200_000) throw new EmailTemplateError(400, "Email body is too long");
  }
  return { name, subject, htmlBody, textBody };
}

export class EmailTemplateService {
  async list(userId: string) {
    const rows = await query<any>("SELECT * FROM messaging_email_templates WHERE user_id = $1 ORDER BY name", [userId]);
    return rows.map(templateRow);
  }

  async get(userId: string, id: string) {
    if (!UUID.test(id)) return null;
    const r = await queryOne<any>("SELECT * FROM messaging_email_templates WHERE id = $1 AND user_id = $2", [id, userId]);
    return r ? templateRow(r) : null;
  }

  async getByName(userId: string, name: string) {
    const r = await queryOne<any>("SELECT * FROM messaging_email_templates WHERE user_id = $1 AND lower(name) = lower($2)", [userId, name.trim()]);
    return r ? templateRow(r) : null;
  }

  async create(userId: string, input: any) {
    const v = validate(input);
    if (await this.getByName(userId, v.name!)) throw new EmailTemplateError(409, "A template with this name already exists");
    const r = await queryOne<any>(
      `INSERT INTO messaging_email_templates (user_id, name, subject, html_body, text_body) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [userId, v.name, v.subject, v.htmlBody, v.textBody ?? null],
    );
    return templateRow(r);
  }

  async update(userId: string, id: string, input: any) {
    const current = await this.get(userId, id);
    if (!current) throw new EmailTemplateError(404, "Template not found");
    const v = validate(input, true);
    if (v.name && v.name.toLowerCase() !== current.name.toLowerCase() && (await this.getByName(userId, v.name))) {
      throw new EmailTemplateError(409, "A template with this name already exists");
    }
    const r = await queryOne<any>(
      `UPDATE messaging_email_templates SET name = $3, subject = $4, html_body = $5, text_body = $6, updated_at = now()
       WHERE id = $1 AND user_id = $2 RETURNING *`,
      [id, userId, v.name ?? current.name, v.subject ?? current.subject, v.htmlBody ?? current.htmlBody, v.textBody ?? current.textBody ?? null],
    );
    return templateRow(r);
  }

  async remove(userId: string, id: string) {
    const current = await this.get(userId, id);
    if (!current) throw new EmailTemplateError(404, "Template not found");
    await query("DELETE FROM messaging_email_templates WHERE id = $1 AND user_id = $2", [id, userId]);
  }

  async sendEmailByName(
    userId: string,
    templateName: string,
    to: string,
    variables: Record<string, unknown> = {},
    meta: { callId?: string; agentId?: string } = {},
  ): Promise<{ success: boolean; error?: string; messageId?: string }> {
    const template = templateName ? await this.getByName(userId, templateName) : null;
    if (!template) return this.log(userId, null, templateName, to, { success: false, error: `Email template "${templateName}" not found` }, meta);
    return this.sendTemplate(userId, template, to, variables, meta);
  }

  async sendTemplate(
    userId: string,
    template: ReturnType<typeof templateRow>,
    to: string,
    variables: Record<string, unknown> = {},
    meta: { callId?: string; agentId?: string } = {},
  ) {
    const recipient = String(to || "").trim();
    if (!EMAIL.test(recipient)) return this.log(userId, template.id, template.name, recipient, { success: false, error: "Invalid email address" }, meta);
    const { sendEmail } = getCoreServices();
    if (!sendEmail) return this.log(userId, template.id, template.name, recipient, { success: false, error: "Email sending is not available" }, meta);
    const subject = render(template.subject, variables, false).replace(/[\r\n]+/g, " ").slice(0, 500);
    const html = render(template.htmlBody, variables, true);
    const text = template.textBody ? render(template.textBody, variables, false) : undefined;
    let result: { success: boolean; error?: string; messageId?: string };
    try {
      result = await sendEmail(recipient, subject, html, undefined, { text, tags: [{ name: "source", value: "messaging" }] });
    } catch (e: any) {
      result = { success: false, error: e?.message || "Email failed" };
    }
    return this.log(userId, template.id, template.name, recipient, result, meta);
  }

  private async log(
    userId: string,
    templateId: string | null,
    templateName: string | null,
    recipient: string,
    result: { success: boolean; error?: string; messageId?: string },
    meta: { callId?: string; agentId?: string },
  ) {
    try {
      await query(
        `INSERT INTO messaging_email_logs (user_id, template_id, template_name, recipient, status, error, call_id, agent_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [userId, templateId, templateName, recipient.slice(0, 320) || "(none)", result.success ? "sent" : "failed", result.error ?? null, meta.callId ?? null, meta.agentId ?? null],
      );
    } catch (e) {
      console.error("[Messaging] Failed to write email log:", e);
    }
    return result;
  }

  async recentLogs(userId: string, limit = 50) {
    const rows = await query<any>(
      "SELECT * FROM messaging_email_logs WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2",
      [userId, Math.min(Math.max(limit, 1), 200)],
    );
    return rows.map((r) => ({ id: r.id, templateName: r.template_name, recipient: r.recipient, status: r.status, error: r.error, callId: r.call_id, createdAt: r.created_at }));
  }
}

export const emailTemplateService = new EmailTemplateService();
