/**
 * INB-01 / INB-02: lead sources — the API, webhook URLs (one per source, e.g. "Facebook ads via Zapier"), website forms
 * and the chatbot. Each has a private token (its URL) and, for webhooks and forms, a field mapping.
 */
import crypto from "crypto";
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { encrypt, decrypt } from "../integrations/crypto";
import { CREATABLE_SOURCE_KINDS, LEAD_FIELDS, SOURCE_KIND_LABEL, type SourceKind } from "@shared/inbound";

export class InboundError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const ID = /^[0-9a-f-]{36}$/i;
const newToken = () => crypto.randomBytes(18).toString("base64url");

export interface LeadSource {
  id: string;
  userId: string;
  name: string;
  kind: SourceKind;
  token: string;
  sourceLabel: string;
  fieldMapping: Record<string, string>;
  formConfig: FormConfig | null;
  allowedOrigins: string[];
  captcha: { provider: "turnstile"; siteKey: string; hasSecret: boolean } | null;
  enabled: boolean;
  receivedCount: number;
  lastReceivedAt: Date | null;
  createdAt: Date;
}

export interface FormField { name: string; label: string; type: "text" | "email" | "tel" | "textarea" | "select"; required: boolean; options?: string[] }
export interface FormConfig { title: string; submitLabel: string; successMessage: string; redirectUrl: string | null; fields: FormField[] }

export const DEFAULT_FORM: FormConfig = {
  title: "Get in touch",
  submitLabel: "Send",
  successMessage: "Thanks! We'll contact you shortly.",
  redirectUrl: null,
  fields: [
    { name: "name", label: "Name", type: "text", required: true },
    { name: "phone", label: "Phone", type: "tel", required: true },
    { name: "email", label: "Email", type: "email", required: false },
    { name: "message", label: "Message", type: "textarea", required: false },
  ],
};

export function sourceRow(r: any): LeadSource {
  return {
    id: r.id, userId: r.user_id, name: r.name, kind: r.kind, token: r.token, sourceLabel: r.source_label,
    fieldMapping: r.field_mapping ?? {}, formConfig: r.form_config ?? null, allowedOrigins: r.allowed_origins ?? [],
    captcha: r.captcha?.siteKey ? { provider: "turnstile", siteKey: r.captcha.siteKey, hasSecret: Boolean(r.captcha.secretEnc) } : null,
    enabled: r.enabled, receivedCount: r.received_count, lastReceivedAt: r.last_received_at, createdAt: r.created_at,
  };
}

const fieldSchema = z.object({
  name: z.string().regex(/^[\w-]{1,60}$/, "Field names: letters, digits, _ and - (max 60)"),
  label: z.string().trim().min(1).max(100),
  type: z.enum(["text", "email", "tel", "textarea", "select"]),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
});

const sourceInput = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.enum(CREATABLE_SOURCE_KINDS),
  sourceLabel: z.string().trim().min(1).max(100).optional(),
  fieldMapping: z.record(z.enum(LEAD_FIELDS), z.string().trim().min(1).max(200)).optional(),
  formConfig: z.object({
    title: z.string().trim().max(200).default(DEFAULT_FORM.title),
    submitLabel: z.string().trim().min(1).max(60).default(DEFAULT_FORM.submitLabel),
    successMessage: z.string().trim().min(1).max(500).default(DEFAULT_FORM.successMessage),
    redirectUrl: z.string().url().regex(/^https:\/\//, "Redirect must be an https URL").nullable().optional(),
    fields: z.array(fieldSchema).min(1).max(20),
  }).nullable().optional(),
  allowedOrigins: z.array(z.string().trim().min(3).max(200)).max(20).optional(),
  captcha: z.object({ siteKey: z.string().trim().min(5).max(200), secret: z.string().trim().min(5).max(200).optional() }).nullable().optional(),
  enabled: z.boolean().optional(),
});

export async function listSources(userId: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM lead_sources WHERE user_id = $1 ORDER BY created_at`, [userId]);
  return rows.map(sourceRow);
}

export async function getSource(userId: string, id: string) {
  if (!ID.test(id)) throw new InboundError(404, "Lead source not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM lead_sources WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new InboundError(404, "Lead source not found");
  return sourceRow(rows[0]);
}

/** By its URL token (public endpoints). Disabled sources are not found. */
export async function sourceByToken(token: string) {
  if (!/^[\w-]{10,64}$/.test(token)) return null;
  const { rows } = await utcQuery(pool, `SELECT * FROM lead_sources WHERE token = $1 AND enabled = true`, [token]);
  return rows[0] ? { source: sourceRow(rows[0]), captchaSecret: decrypt(rows[0].captcha?.secretEnc) } : null;
}

function validateFields(fields: FormField[]) {
  const names = fields.map((f) => f.name);
  if (new Set(names).size !== names.length) throw new InboundError(400, "Form fields need different names");
  if (!fields.some((f) => /^(phone|email|tel|mobile|e-?mail)/i.test(f.name) || f.type === "email" || f.type === "tel")) {
    throw new InboundError(400, "A form needs a phone or an email field");
  }
  for (const f of fields) if (f.type === "select" && !f.options?.length) throw new InboundError(400, `"${f.label}" needs options`);
}

export async function createSource(userId: string, raw: unknown) {
  const input = sourceInput.parse(raw);
  const form = input.kind === "website_form" ? (input.formConfig ?? DEFAULT_FORM) : null;
  if (form) validateFields(form.fields);
  if (input.captcha && !input.captcha.secret) throw new InboundError(400, "The captcha needs its secret key");
  const { rows } = await utcQuery(pool,
    `INSERT INTO lead_sources (user_id, name, kind, token, source_label, field_mapping, form_config, allowed_origins, captcha, enabled)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [userId, input.name, input.kind, newToken(), input.sourceLabel ?? (input.kind === "webhook" || input.kind === "api" ? input.name : SOURCE_KIND_LABEL[input.kind]),
      JSON.stringify(input.fieldMapping ?? {}), form ? JSON.stringify({ ...form, redirectUrl: form.redirectUrl ?? null }) : null,
      input.allowedOrigins ?? [], input.captcha ? JSON.stringify({ provider: "turnstile", siteKey: input.captcha.siteKey, secretEnc: encrypt(input.captcha.secret!) }) : null,
      input.enabled ?? true]);
  const source = sourceRow(rows[0]);
  // INB-04: Google Ads / TikTok sources get their key at once.
  const { initAdSource } = await import("./ad-leads");
  await initAdSource(source);
  return source;
}

export async function updateSource(userId: string, id: string, raw: unknown) {
  const current = await getSource(userId, id);
  const input = sourceInput.partial().parse(raw);
  if (input.kind && input.kind !== current.kind) throw new InboundError(400, "The kind of a source can't change");
  const form = input.formConfig !== undefined ? input.formConfig : current.formConfig;
  if (current.kind === "website_form" && form) validateFields(form.fields);
  let captchaSql = "captcha";
  const params: unknown[] = [id, userId, input.name ?? current.name, input.sourceLabel ?? current.sourceLabel,
    JSON.stringify(input.fieldMapping ?? current.fieldMapping), form ? JSON.stringify({ ...form, redirectUrl: form.redirectUrl ?? null }) : null,
    input.allowedOrigins ?? current.allowedOrigins, input.enabled ?? current.enabled];
  if (input.captcha === null) captchaSql = "NULL";
  else if (input.captcha) {
    // Keeping the stored secret when only the site key changes.
    const { rows } = await utcQuery(pool, `SELECT captcha FROM lead_sources WHERE id = $1`, [id]);
    const secretEnc = input.captcha.secret ? encrypt(input.captcha.secret) : rows[0]?.captcha?.secretEnc;
    if (!secretEnc) throw new InboundError(400, "The captcha needs its secret key");
    params.push(JSON.stringify({ provider: "turnstile", siteKey: input.captcha.siteKey, secretEnc }));
    captchaSql = `$${params.length}::jsonb`;
  }
  const { rows } = await utcQuery(pool,
    `UPDATE lead_sources SET name = $3, source_label = $4, field_mapping = $5::jsonb, form_config = $6::jsonb, allowed_origins = $7,
       enabled = $8, captcha = ${captchaSql}, updated_at = now() AT TIME ZONE 'UTC'
     WHERE id = $1 AND user_id = $2 RETURNING *`, params);
  return sourceRow(rows[0]);
}

/** A new URL: the old webhook / form link stops working at once. */
export async function rotateToken(userId: string, id: string) {
  await getSource(userId, id);
  const { rows } = await utcQuery(pool, `UPDATE lead_sources SET token = $3, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1 AND user_id = $2 RETURNING *`, [id, userId, newToken()]);
  return sourceRow(rows[0]);
}

export async function deleteSource(userId: string, id: string) {
  await getSource(userId, id);
  await utcQuery(pool, `DELETE FROM lead_sources WHERE id = $1 AND user_id = $2`, [id, userId]);
}

/** INB-03: the lead source of a Facebook / Instagram lead form (created when the form is switched on). */
export async function createMetaFormSource(userId: string, formName: string, fieldMapping: Record<string, string>) {
  const { rows } = await utcQuery(pool,
    `INSERT INTO lead_sources (user_id, name, kind, token, source_label, field_mapping) VALUES ($1, $2, 'meta_lead_ads', $3, $4, $5) RETURNING *`,
    [userId, `Facebook: ${formName}`.slice(0, 100), newToken(), `Facebook lead ads: ${formName}`.slice(0, 100), JSON.stringify(fieldMapping)]);
  return sourceRow(rows[0]);
}

/**
 * The account's built-in source for a kind, created on first use: API leads without a source, chatbot leads,
 * positive replies to campaigns (CMP-05) and contacts from an external CRM (INB-11).
 */
/** The sources the platform makes itself, one per account, the first time a lead comes in through them. */
export type BuiltInSourceKind = "api" | "chat" | "whatsapp" | "sms" | "messenger" | "campaign_reply" | "crm_sync";

export async function builtInSource(userId: string, kind: BuiltInSourceKind) {
  const { rows } = await utcQuery(pool, `SELECT * FROM lead_sources WHERE user_id = $1 AND kind = $2 ORDER BY created_at LIMIT 1`, [userId, kind]);
  if (rows[0]) return sourceRow(rows[0]);
  const name = SOURCE_KIND_LABEL[kind];
  const { rows: made } = await utcQuery(pool,
    `INSERT INTO lead_sources (user_id, name, kind, token, source_label) VALUES ($1, $2, $3, $4, $2) RETURNING *`, [userId, name, kind, newToken()]);
  return sourceRow(made[0]);
}
