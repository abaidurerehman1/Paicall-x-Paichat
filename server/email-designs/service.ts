/**
 * CMP-08: email designs and the brand kit.
 *   brand kit        logo, colours, font, footer, address, social links (workspaces.brand_kit)
 *   designs          saved block designs per workspace (email_designs); starters to begin from
 *   preview          the exact HTML and plain text, plus checks for what breaks in email clients
 *   AI               "write this section" in the brand voice
 *   images           uploaded PNG / JPEG / GIF / WebP (public, so email clients can load them)
 *   sending          a campaign or automation email step with a design: the design's HTML with the person's tokens
 *                    filled in, links made absolute, tracking (marketing) and, at sending, the unsubscribe footer
 */
import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";
import { getOrCreateWorkspace } from "../services/workspace";
import { renderTemplate } from "../automations/logic";
import { trackHtml, trackingBase } from "../messaging-tracking/tracking";
import {
  checkDesign, DEFAULT_BRAND_KIT, DesignInputError, designText, normalizeBrandKit, normalizeDesign, renderDesign, STARTER_DESIGNS,
  type BrandKit, type EmailDesign,
} from "@shared/email-design";

import { openAiKey } from "../services/platform-keys";
export class DesignError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const ID = /^[0-9a-f-]{36}$/i;

function parse(raw: unknown): EmailDesign {
  try {
    return normalizeDesign(raw);
  } catch (e) {
    if (e instanceof DesignInputError) throw new DesignError(400, e.message);
    throw e;
  }
}

// ── Brand kit ────────────────────────────────────────────────────────────────────────

export async function getBrandKit(userId: string): Promise<BrandKit> {
  const { rows } = await utcQuery(pool, `SELECT brand_kit FROM workspaces WHERE user_id = $1`, [userId]);
  return normalizeBrandKit(rows[0]?.brand_kit ?? {}, DEFAULT_BRAND_KIT);
}

export async function saveBrandKit(userId: string, raw: unknown): Promise<BrandKit> {
  const kit = normalizeBrandKit(raw, await getBrandKit(userId));
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET brand_kit = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(kit)]);
  return kit;
}

// ── Designs ──────────────────────────────────────────────────────────────────────────

const view = (r: any) => ({ id: r.id as string, name: r.name as string, design: r.design as EmailDesign, createdAt: r.created_at, updatedAt: r.updated_at });

export async function listDesigns(userId: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM email_designs WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 200`, [userId]);
  return { designs: rows.map(view), starters: STARTER_DESIGNS.map((s) => ({ key: s.key, name: s.name })) };
}

export async function getDesign(userId: string, id: string) {
  if (!ID.test(id)) throw new DesignError(404, "Design not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM email_designs WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new DesignError(404, "Design not found");
  return view(rows[0]);
}

export async function createDesign(userId: string, raw: any) {
  const name = String(raw?.name ?? "").trim().slice(0, 120);
  if (!name) throw new DesignError(400, "Give the design a name");
  const starter = STARTER_DESIGNS.find((s) => s.key === raw?.starter);
  const design = parse(raw?.design ?? starter?.design ?? { preheader: "", blocks: [{ type: "logo" }, { type: "text", text: "" }, { type: "footer" }] });
  const { rows } = await utcQuery(pool, `INSERT INTO email_designs (user_id, name, design) VALUES ($1, $2, $3) RETURNING *`, [userId, name, JSON.stringify(design)]);
  return view(rows[0]);
}

export async function updateDesign(userId: string, id: string, raw: any) {
  const current = await getDesign(userId, id);
  const name = raw?.name === undefined ? current.name : String(raw.name).trim().slice(0, 120) || current.name;
  const design = raw?.design === undefined ? current.design : parse(raw.design);
  const { rows } = await utcQuery(pool, `UPDATE email_designs SET name = $3, design = $4, updated_at = now() WHERE id = $1 AND user_id = $2 RETURNING *`,
    [id, userId, name, JSON.stringify(design)]);
  return view(rows[0]);
}

/** A design still used by a campaign that isn't finished (or a live automation) can't be deleted. */
export async function deleteDesign(userId: string, id: string) {
  await getDesign(userId, id);
  const { rows } = await utcQuery(pool,
    `SELECT name FROM messaging_campaigns WHERE user_id = $1 AND status NOT IN ('completed', 'cancelled') AND steps @> $2::jsonb
     UNION ALL
     SELECT a.name FROM automations a JOIN automation_versions v ON v.id = a.published_version_id
     WHERE a.user_id = $1 AND a.status = 'active' AND v.graph::text LIKE '%' || $3 || '%'
     LIMIT 1`, [userId, JSON.stringify([{ designId: id }]), id]);
  if (rows[0]) throw new DesignError(409, `"${rows[0].name}" uses this design: change it there first`);
  await utcQuery(pool, `DELETE FROM email_designs WHERE id = $1 AND user_id = $2`, [id, userId]);
  return { deleted: true };
}

// ── Rendering ────────────────────────────────────────────────────────────────────────

/** Relative image and link addresses (uploads) become the app's own absolute addresses: emails need full URLs. */
export function absolutize(html: string, base = getDomain().replace(/\/+$/, "")): string {
  return html.replace(/(\s(?:src|href)=")(\/[^"/][^"]*)"/g, (_m, pre, p) => `${pre}${base}${p}"`);
}

/** A sample person for previews and test sends. */
const SAMPLE = { contact: { firstName: "Sara", lastName: "Khan", name: "Sara Khan", email: "sara@example.com", company: "Example Co", customFields: {} }, lead: null };

/** The design as a sample person gets it, with the checks (run on the design itself). */
export async function preview(userId: string, raw: unknown) {
  const design = parse(raw);
  const kit = await getBrandKit(userId);
  const template = absolutize(renderDesign(design, kit));
  const html = renderTemplate(template, SAMPLE, { html: true });
  return { html, text: renderTemplate(designText(design, kit), SAMPLE), issues: checkDesign(design, template), sizeKb: Math.round(new TextEncoder().encode(template).length / 102.4) / 10 };
}

/** For sending: the person's tokens filled in, absolute links, and tracking for marketing email. */
export async function designEmail(userId: string, designId: string, ctx: unknown, category: "marketing" | "transactional",
  ref: { u: string; a: string | null; r: string | null; n: string | null } | null): Promise<{ html: string; text: string } | null> {
  if (!ID.test(designId)) return null;
  const { rows } = await utcQuery(pool, `SELECT design FROM email_designs WHERE id = $1 AND user_id = $2`, [designId, userId]);
  if (!rows[0]) return null;
  const design = normalizeDesign(rows[0].design);
  const kit = await getBrandKit(userId);
  const html = absolutize(renderTemplate(renderDesign(design, kit), ctx, { html: true }));
  const text = renderTemplate(designText(design, kit), ctx);
  if (category !== "marketing" || !ref) return { html, text };
  const contactId = (ctx as any)?.contact?.id ?? null;
  return { html: trackHtml(html, { ...ref, g: contactId, c: "email" }, await trackingBase(ref.u)), text };
}

// ── AI: write this section ───────────────────────────────────────────────────────────

export async function writeSection(userId: string, raw: any) {
  const key = openAiKey();
  if (!key) throw new DesignError(503, "AI writing needs OPENAI_API_KEY");
  const kind = ["heading", "text", "button", "columns"].includes(raw?.blockType) ? raw.blockType : "text";
  const instruction = String(raw?.instruction ?? "").trim().slice(0, 500);
  if (!instruction) throw new DesignError(400, "Say what the section should say");
  const [{ getBrandVoice }, { businessName }] = await Promise.all([import("../messaging-campaigns/service"), import("../bulk-email/send")]);
  const [voice, business] = await Promise.all([getBrandVoice(userId), businessName(userId)]);
  const shape = kind === "heading" ? `{"text":"a heading, max 60 characters"}`
    : kind === "button" ? `{"label":"a button label, 2-4 words"}`
    : kind === "columns" ? `{"left":"short text for the left column (40-70 words)","right":"short text for the right column (40-70 words)"}`
    : `{"text":"40-120 words in short paragraphs separated by a blank line"}`;
  const { getOpenAIBaseUrl } = await import("../modules/chat/chat-text");
  const res = await fetch(`${getOpenAIBaseUrl()}/v1/chat/completions`, {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      model: process.env.CAMPAIGN_COPY_MODEL || "gpt-4o-mini", temperature: 0.7, max_tokens: 500, response_format: { type: "json_object" },
      messages: [
        { role: "system", content: `You write one section of a marketing email for ${business ?? "a business"}. Brand voice: tone "${voice.tone}"${voice.audience ? `, for ${voice.audience}` : ""}.`
          + (voice.dos.length ? ` Do: ${voice.dos.join("; ")}.` : "") + (voice.donts.length ? ` Don't: ${voice.donts.join("; ")}.` : "")
          + ` You may use **bold**, *italic* and [link text](https://…) and tokens like {{contact.firstName|there}}. No spam phrases, no ALL CAPS, at most one exclamation mark. Don't invent prices or facts not given. Answer JSON only: ${shape}.` },
        { role: "user", content: JSON.stringify({ instruction, current: String(raw?.current ?? "").slice(0, 2000), rest: String(raw?.context ?? "").slice(0, 2000) }) },
      ],
    }),
  });
  if (!res.ok) throw new DesignError(502, `The AI didn't answer (${res.status}); try again`);
  let j: any = {};
  try { j = JSON.parse(String((await res.json())?.choices?.[0]?.message?.content ?? "{}")); } catch { /* empty */ }
  const clip = (v: unknown, n: number) => String(v ?? "").slice(0, n);
  return kind === "button" ? { label: clip(j.label, 80) } : kind === "columns" ? { left: clip(j.left, 3000), right: clip(j.right, 3000) } : { text: clip(j.text, kind === "heading" ? 300 : 5000) };
}

// ── Images ───────────────────────────────────────────────────────────────────────────

const IMAGE_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const MAGIC: Array<[string, (b: Buffer) => boolean]> = [
  ["png", (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ["jpg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["gif", (b) => b.subarray(0, 4).toString("ascii") === "GIF8"],
  ["webp", (b) => b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP"],
];

/** An image for emails (public, so inboxes can load it). The file content must really be the image type. */
export async function uploadImage(userId: string, file: { buffer: Buffer; mimetype: string; size: number }) {
  const ext = IMAGE_TYPES[file.mimetype];
  if (!ext) throw new DesignError(400, "Use a PNG, JPEG, GIF or WebP image (SVG doesn't show in most email apps)");
  if (file.size > 2 * 1024 * 1024) throw new DesignError(400, "Images up to 2 MB (smaller loads faster in inboxes)");
  if (!MAGIC.find(([e]) => e === ext)?.[1](file.buffer)) throw new DesignError(400, "The file is not a valid image");
  const dir = path.join(process.cwd(), "client", "public", "uploads", "email-images", userId.replace(/[^a-z0-9-]/gi, ""));
  await fs.mkdir(dir, { recursive: true });
  const name = `${crypto.randomUUID()}.${ext}`;
  await fs.writeFile(path.join(dir, name), file.buffer);
  return { url: `/uploads/email-images/${userId.replace(/[^a-z0-9-]/gi, "")}/${name}`, absoluteUrl: `${getDomain().replace(/\/+$/, "")}/uploads/email-images/${userId.replace(/[^a-z0-9-]/gi, "")}/${name}` };
}

// ── Test ─────────────────────────────────────────────────────────────────────────────

export async function sendTest(userId: string, raw: any) {
  const to = String(raw?.to ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new DesignError(400, "Enter a valid email address");
  const design = parse(raw?.design);
  const kit = await getBrandKit(userId);
  const sample = { ...SAMPLE, contact: { ...SAMPLE.contact, email: to } };
  const html = absolutize(renderTemplate(renderDesign(design, kit), sample, { html: true }));
  const { sendEmailTo } = await import("../outreach/channels");
  const res = await sendEmailTo(userId, {
    to, subject: `[Test] ${String(raw?.subject ?? "Email design").slice(0, 150)}`, html, text: renderTemplate(designText(design, kit), sample),
    category: "transactional", reference: `design-test:${userId}`, providerRef: `design-test:${userId}:${Date.now()}`, metadata: { source: "design_test" },
  });
  if (res.status !== "sent") throw new DesignError(400, res.detail);
  return { sent: true, detail: res.detail };
}
