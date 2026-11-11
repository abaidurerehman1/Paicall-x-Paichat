/**
 * INB-04: lead forms of Google Ads, TikTok and LinkedIn → leads in the CRM with the ad's attribution.
 *
 * Each is a lead source (Lead intake → Sources) with its own webhook URL (an unguessable token) plus the platform's
 * own check:
 *   Google Ads   POST /api/public/ad-leads/google/:token. Google sends the "key" you enter in the lead form's webhook
 *                settings in every lead (google_key); it must match the source's key. "Send test data" leads are kept
 *                and marked as test leads.
 *   TikTok       POST /api/public/ad-leads/tiktok/:token. With a secret set, the request must carry it
 *                (Authorization: Bearer <secret> or X-Webhook-Secret).
 *   LinkedIn     Lead Sync API (needs LinkedIn's partner access). GET with ?challengeCode answers the webhook validation
 *                (HMAC-SHA256 of the code with the app's client secret); POST notifications must carry X-LI-Signature
 *                (HMAC-SHA256 of the body); each new lead is then read from the API with the source's access token.
 * Leads go through ingestLead (dedupe by the platform's lead id, routing, instant response, owner alert), with
 * utm_source / medium / campaign from the ad and the full attribution (campaign, ad group, ad, form, click id, test).
 */
import crypto from "crypto";
import { Router, type Request, type Response } from "express";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { encrypt, decrypt } from "../integrations/crypto";
import { AdLeadError, parseGoogleAdsLead, parseLinkedInLead, parseTikTokLead, toLeadPayload, urnId, type AdLead, type LinkedInQuestion } from "@shared/ad-leads";
import { getSource, InboundError, sourceByToken, type LeadSource } from "./sources";
import { ingestLead } from "./intake";

export interface AdSecrets { key?: string; secret?: string; clientSecret?: string; accessToken?: string; lastError?: string | null }

const newSecret = () => crypto.randomBytes(24).toString("base64url");

export async function readSecrets(sourceId: string): Promise<AdSecrets> {
  const { rows } = await utcQuery(pool, `SELECT secrets_enc FROM lead_sources WHERE id = $1`, [sourceId]);
  const plain = decrypt(rows[0]?.secrets_enc);
  try { return plain ? JSON.parse(plain) : {}; } catch { return {}; }
}

async function writeSecrets(sourceId: string, s: AdSecrets) {
  await utcQuery(pool, `UPDATE lead_sources SET secrets_enc = $2, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [sourceId, encrypt(JSON.stringify(s))]);
}

/** New Google Ads / TikTok sources get their key at once (shown in the source's setup). */
export async function initAdSource(source: LeadSource) {
  if (source.kind === "google_ads") await writeSecrets(source.id, { key: newSecret() });
  if (source.kind === "tiktok_lead_ads") await writeSecrets(source.id, { secret: newSecret() });
}

const PATH: Record<string, string> = { google_ads: "google", tiktok_lead_ads: "tiktok", linkedin_lead_gen: "linkedin" };

/** What the user copies into the ad platform, and what is set (secrets are only shown for Google's key / TikTok's secret, which the user must paste there). */
export async function adSetup(userId: string, id: string) {
  const source = await getSource(userId, id);
  if (!PATH[source.kind]) throw new InboundError(400, "Not an ad platform source");
  const s = await readSecrets(id);
  return {
    kind: source.kind, path: `/api/public/ad-leads/${PATH[source.kind]}/${source.token}`,
    key: s.key ?? null, secret: s.secret ?? null, hasClientSecret: !!s.clientSecret, hasAccessToken: !!s.accessToken, lastError: s.lastError ?? null,
  };
}

/** LinkedIn credentials, a new Google key or TikTok secret. Secrets are stored encrypted. */
export async function saveAdSettings(userId: string, id: string, raw: any) {
  const source = await getSource(userId, id);
  const s = await readSecrets(id);
  if (source.kind === "linkedin_lead_gen") {
    if (typeof raw?.clientSecret === "string" && raw.clientSecret.trim()) s.clientSecret = raw.clientSecret.trim().slice(0, 300);
    if (typeof raw?.accessToken === "string" && raw.accessToken.trim()) { s.accessToken = raw.accessToken.trim().slice(0, 4000); s.lastError = null; }
  } else if (source.kind === "google_ads" && raw?.regenerate) s.key = newSecret();
  else if (source.kind === "tiktok_lead_ads" && raw?.regenerate) s.secret = newSecret();
  else if (!PATH[source.kind]) throw new InboundError(400, "Not an ad platform source");
  await writeSecrets(id, s);
  return adSetup(userId, id);
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
export const linkedInHmac = (secret: string, data: string | Buffer) => crypto.createHmac("sha256", secret).update(data).digest("hex");

async function ingestAd(source: LeadSource, lead: AdLead, prefix: string) {
  return ingestLead(source.userId, source, toLeadPayload(lead), { externalRef: `${prefix}:${lead.externalId}` });
}

// ── LinkedIn API ─────────────────────────────────────────────────────────────────────

const LI_BASE = () => (process.env.LINKEDIN_API_BASE || "https://api.linkedin.com").replace(/\/+$/, "");
const LI_VERSION = () => process.env.LINKEDIN_API_VERSION || "202501";

async function liGet(token: string, path: string) {
  const res = await fetch(`${LI_BASE()}${path}`, {
    headers: { Authorization: `Bearer ${token}`, "LinkedIn-Version": LI_VERSION(), "X-Restli-Protocol-Version": "2.0.0" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new InboundError(502, res.status === 401 ? "LinkedIn refused the access token (expired?): reconnect it in the source's settings" : `LinkedIn answered ${res.status}`);
  return res.json() as Promise<any>;
}

/** Reads a new lead from the Lead Sync API and ingests it. */
async function fetchLinkedInLead(source: LeadSource, secrets: AdSecrets, note: any) {
  const responseUrn = String(note?.leadGenFormResponse ?? note?.leadGenFormResponseUrn ?? "");
  const responseId = urnId(responseUrn);
  if (!responseId) return null;
  try {
    const resp = await liGet(secrets.accessToken!, `/rest/leadFormResponses/${encodeURIComponent(responseId)}`);
    const formId = urnId(resp.versionedLeadGenFormUrn ?? note?.leadGenForm);
    let questions: LinkedInQuestion[] = [];
    if (formId) {
      const form = await liGet(secrets.accessToken!, `/rest/leadForms/${encodeURIComponent(formId)}`).catch(() => null);
      questions = form?.content?.questions ?? form?.questions ?? [];
    }
    const lead = parseLinkedInLead({ ...resp, id: resp.id ?? responseId }, questions);
    if (secrets.lastError) await writeSecrets(source.id, { ...secrets, lastError: null });
    return ingestAd(source, lead, "linkedin");
  } catch (e: any) {
    await writeSecrets(source.id, { ...secrets, lastError: String(e?.message ?? e).slice(0, 300) });
    throw e;
  }
}

// ── Public routes ────────────────────────────────────────────────────────────────────

const hits = new Map<string, number[]>();
function limited(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) return true;
  list.push(now);
  hits.set(key, list);
  if (hits.size > 50_000) hits.clear();
  return false;
}

async function sourceOf(req: Request, res: Response, kind: string): Promise<LeadSource | null> {
  const found = await sourceByToken(req.params.token);
  if (!found || found.source.kind !== kind) { res.status(404).json({ success: false, error: "Unknown lead URL" }); return null; }
  if (limited(`ad:${found.source.id}`, 600, 60_000)) { res.status(429).json({ success: false, error: "Too many leads at once" }); return null; }
  return found.source;
}

function fail(res: Response, e: any, where: string) {
  if (e instanceof AdLeadError) return res.status(400).json({ success: false, error: e.message });
  if (e instanceof InboundError) return res.status(e.status).json({ success: false, error: e.message });
  if (e?.name === "LeadInputError") return res.status(400).json({ success: false, error: e.message });
  console.error(`[Ad leads] ${where}:`, e);
  return res.status(500).json({ success: false, error: "Could not take the lead" });
}

export function createPublicAdLeadRoutes(): Router {
  const router = Router();

  router.post("/google/:token", async (req, res) => {
    try {
      const source = await sourceOf(req, res, "google_ads");
      if (!source) return;
      const lead = parseGoogleAdsLead(req.body);
      const { key } = await readSecrets(source.id);
      if (!key || !lead.key || !same(lead.key, key)) return res.status(403).json({ success: false, error: "The key does not match this lead source" });
      const out = await ingestAd(source, lead, "google_ads");
      res.status(200).json({ success: true, data: { leadId: out.leadId, created: out.created } });
    } catch (e) { fail(res, e, "google"); }
  });

  router.post("/tiktok/:token", async (req, res) => {
    try {
      const source = await sourceOf(req, res, "tiktok_lead_ads");
      if (!source) return;
      const { secret } = await readSecrets(source.id);
      const given = String(req.headers["x-webhook-secret"] ?? "") || String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
      if (secret && !(given && same(given, secret))) return res.status(403).json({ success: false, error: "The secret does not match this lead source" });
      const items = Array.isArray(req.body?.leads) ? req.body.leads : Array.isArray(req.body) ? req.body : [req.body];
      const results = [];
      for (const item of items.slice(0, 100)) results.push(await ingestAd(source, parseTikTokLead(item), "tiktok"));
      res.status(200).json({ success: true, data: results.map((r) => ({ leadId: r.leadId, created: r.created })) });
    } catch (e) { fail(res, e, "tiktok"); }
  });

  // LinkedIn webhook validation: echo the challenge with its HMAC.
  router.get("/linkedin/:token", async (req, res) => {
    try {
      const source = await sourceOf(req, res, "linkedin_lead_gen");
      if (!source) return;
      const code = String(req.query.challengeCode ?? "");
      const { clientSecret } = await readSecrets(source.id);
      if (!code || !clientSecret) return res.status(400).json({ success: false, error: "challengeCode and the app's client secret are needed" });
      res.json({ challengeCode: code, challengeResponse: linkedInHmac(clientSecret, code) });
    } catch (e) { fail(res, e, "linkedin challenge"); }
  });

  router.post("/linkedin/:token", async (req, res) => {
    try {
      const source = await sourceOf(req, res, "linkedin_lead_gen");
      if (!source) return;
      const secrets = await readSecrets(source.id);
      const raw: Buffer | undefined = (req as any).rawBody;
      const sig = String(req.headers["x-li-signature"] ?? "").replace(/^hmacsha256=/i, "");
      if (!secrets.clientSecret || !raw || !sig || !same(sig, linkedInHmac(secrets.clientSecret, raw))) {
        return res.status(403).json({ success: false, error: "Invalid signature" });
      }
      if (!secrets.accessToken) return res.status(409).json({ success: false, error: "Add the LinkedIn access token to this lead source" });
      const notes = Array.isArray(req.body) ? req.body : Array.isArray(req.body?.elements) ? req.body.elements : [req.body];
      let created = 0;
      for (const n of notes.slice(0, 100)) {
        if (n?.leadAction && n.leadAction !== "CREATED") continue;
        const out = await fetchLinkedInLead(source, secrets, n);
        if (out?.created) created++;
      }
      res.status(200).json({ success: true, data: { created } });
    } catch (e) { fail(res, e, "linkedin"); }
  });

  return router;
}
