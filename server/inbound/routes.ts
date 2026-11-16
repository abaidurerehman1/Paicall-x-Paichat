/**
 * INB-01 / INB-02 / INB-05 / INB-07 API.
 *
 * Signed in (/api/inbound, team permission "CRM"):
 *   GET POST            /sources                 PATCH DELETE /sources/:id   POST /sources/:id/rotate (new URL)
 *   GET PUT             /response                instant response settings (INB-05)
 *   GET PUT             /routing                 routing settings (INB-07)
 *   GET POST            /reps                    PATCH DELETE /reps/:id
 *   GET POST            /rules                   PATCH DELETE /rules/:id     PUT /rules/order { ids }
 *   GET                 /leads/duplicates        open leads of the same person, grouped (merge.ts)
 *   POST                /leads/merge             { keepId, mergeIds } merge duplicates into one lead
 *   GET                 /leads/:id               source, attribution, touches, response attempts, assignments
 *   POST                /leads/:id/contacted     POST /leads/:id/assign { repId }
 *   GET PUT             /qualification · /alerts (INB-06 / INB-08)   GET POST /followups (INB-09)
 *   POST                /leads/:id/qualification { key, value } or {} (check again)
 *   GET                 /funnel?from&to&by       INB-13 funnel report (by source | channel | rep | agent)
 *   GET PUT             /funnel/settings         won / lost stages      GET /funnel/stages (the account's stages)
 *   PUT                 /leads/:id/lost-reason   { reason } (null clears)
 *
 * Public:
 *   POST /api/v1/leads                           API key with leads:write. Body: the lead (+ optional sourceId).
 *   POST /api/public/leads/:token                a webhook source's URL (JSON or form fields; Zapier, Make, ad platforms)
 *   GET  /api/public/lead-forms/:token           a website form's fields and texts (for /lead-form.js)
 *   POST /api/public/lead-forms/:token           a website form submission (allowed sites, honeypot, timing, captcha, rate limit)
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { requireApiKeyScope } from "../middleware/apiKeyAuth";
import { LeadInputError, looksLikeSpam, originAllowed } from "@shared/inbound";
import { builtInSource, createSource, deleteSource, getSource, InboundError, listSources, rotateToken, sourceByToken, updateSource, type LeadSource } from "./sources";
import { ingestLead } from "./intake";
import { getResponseSettings, responseFor, saveResponseSettings } from "./response";
import { getQualificationSettings, qualifyLead, saveQualificationSettings, setAnswer } from "./qualification";
import { getAlertSettings, saveAlertSettings } from "./alerts";
import { createFollowups, DEFAULT_STEPS, listFollowups } from "./followups";
import { funnelReport, getFunnelSettings, saveFunnelSettings, setLostReason, stageOptions } from "./funnel";
import { FunnelInputError, normalizeLostReason } from "@shared/funnel";
import { adSetup, saveAdSettings } from "./ad-leads";
import { duplicateGroups, mergeLeads } from "./merge";
import {
  assignManually, assignmentsFor, deleteRep, deleteRule, getRoutingSettings, listReps, listRules, markContacted, reorderRules,
  saveRep, saveRoutingSettings, saveRule,
} from "./routing";

type AuthedRequest = Request & { userId?: string };

function errorStatus(e: any): { status: number; error: string } | null {
  if (e instanceof InboundError) return { status: e.status, error: e.message };
  if (e instanceof LeadInputError) return { status: 400, error: e.message };
  if (e instanceof z.ZodError) return { status: 400, error: e.errors.map((x) => (x.path.length ? `${x.path.join(".")}: ${x.message}` : x.message)).join("; ") };
  return null;
}

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    const known = errorStatus(e);
    if (known) return res.status(known.status).json({ success: false, error: known.error });
    console.error("[Inbound]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new InboundError(401, "Authentication required");
  return req.userId;
}

const ID = /^[0-9a-f-]{36}$/i;


export function createInboundRoutes(): Router {
  const router = Router();

  router.get("/sources", wrap(async (req, res) => res.json({ success: true, data: await listSources(userIdOf(req)) })));
  router.post("/sources", wrap(async (req, res) => res.status(201).json({ success: true, data: await createSource(userIdOf(req), req.body) })));
  router.patch("/sources/:id", wrap(async (req, res) => res.json({ success: true, data: await updateSource(userIdOf(req), req.params.id, req.body) })));
  router.delete("/sources/:id", wrap(async (req, res) => { await deleteSource(userIdOf(req), req.params.id); res.json({ success: true }); }));
  router.post("/sources/:id/rotate", wrap(async (req, res) => res.json({ success: true, data: await rotateToken(userIdOf(req), req.params.id) })));
  // INB-04: ad platform sources (webhook URL, key / secret, LinkedIn credentials)
  router.get("/sources/:id/ad-setup", wrap(async (req, res) => res.json({ success: true, data: await adSetup(userIdOf(req), req.params.id) })));
  router.put("/sources/:id/ad-settings", wrap(async (req, res) => res.json({ success: true, data: await saveAdSettings(userIdOf(req), req.params.id, req.body ?? {}) })));

  router.get("/response", wrap(async (req, res) => res.json({ success: true, data: await getResponseSettings(userIdOf(req)) })));
  router.put("/response", wrap(async (req, res) => res.json({ success: true, data: await saveResponseSettings(userIdOf(req), req.body) })));
  router.get("/routing", wrap(async (req, res) => res.json({ success: true, data: await getRoutingSettings(userIdOf(req)) })));
  router.put("/routing", wrap(async (req, res) => res.json({ success: true, data: await saveRoutingSettings(userIdOf(req), req.body) })));

  // INB-06 / INB-08 / INB-09
  router.get("/qualification", wrap(async (req, res) => res.json({ success: true, data: await getQualificationSettings(userIdOf(req)) })));
  router.put("/qualification", wrap(async (req, res) => res.json({ success: true, data: await saveQualificationSettings(userIdOf(req), req.body) })));
  router.get("/alerts", wrap(async (req, res) => res.json({ success: true, data: await getAlertSettings(userIdOf(req)) })));
  router.put("/alerts", wrap(async (req, res) => res.json({ success: true, data: await saveAlertSettings(userIdOf(req), req.body) })));
  router.get("/followups", wrap(async (req, res) => res.json({ success: true, data: { sequences: await listFollowups(userIdOf(req)), defaultSteps: DEFAULT_STEPS } })));
  router.post("/followups", wrap(async (req, res) => res.status(201).json({ success: true, data: await createFollowups(userIdOf(req), req.body) })));

  // INB-13
  router.get("/funnel", wrap(async (req, res) => res.json({ success: true, data: await funnelReport(userIdOf(req), req.query) })));
  router.get("/funnel/settings", wrap(async (req, res) => res.json({ success: true, data: await getFunnelSettings(userIdOf(req)) })));
  router.put("/funnel/settings", wrap(async (req, res) => res.json({ success: true, data: await saveFunnelSettings(userIdOf(req), req.body) })));
  router.get("/funnel/stages", wrap(async (req, res) => res.json({ success: true, data: await stageOptions(userIdOf(req)) })));

  router.get("/reps", wrap(async (req, res) => res.json({ success: true, data: await listReps(userIdOf(req)) })));
  router.post("/reps", wrap(async (req, res) => res.status(201).json({ success: true, data: await saveRep(userIdOf(req), req.body) })));
  router.patch("/reps/:id", wrap(async (req, res) => res.json({ success: true, data: await saveRep(userIdOf(req), req.body, req.params.id) })));
  router.delete("/reps/:id", wrap(async (req, res) => { await deleteRep(userIdOf(req), req.params.id); res.json({ success: true }); }));

  router.get("/rules", wrap(async (req, res) => res.json({ success: true, data: await listRules(userIdOf(req)) })));
  router.post("/rules", wrap(async (req, res) => res.status(201).json({ success: true, data: await saveRule(userIdOf(req), req.body) })));
  router.put("/rules/order", wrap(async (req, res) => res.json({ success: true, data: await reorderRules(userIdOf(req), req.body?.ids) })));
  router.patch("/rules/:id", wrap(async (req, res) => res.json({ success: true, data: await saveRule(userIdOf(req), req.body, req.params.id) })));
  router.delete("/rules/:id", wrap(async (req, res) => { await deleteRule(userIdOf(req), req.params.id); res.json({ success: true }); }));

  // Duplicate leads of one person (before /leads/:id, so "duplicates" is not read as an id)
  router.get("/leads/duplicates", wrap(async (req, res) => res.json({ success: true, data: await duplicateGroups(userIdOf(req)) })));
  router.post("/leads/merge", wrap(async (req, res) => res.json({ success: true, data: await mergeLeads(userIdOf(req), req.body ?? {}) })));

  router.get("/leads/:id", wrap(async (req, res) => {
    const userId = userIdOf(req);
    if (!ID.test(req.params.id)) throw new InboundError(404, "Lead not found");
    const { rows } = await utcQuery(pool,
      `SELECT l.id, l.source_type, l.source_id, l.source_label, l.attribution, l.conversation_id, l.language, l.country, l.product, l.deal_value,
              l.first_response_at, l.first_response_channel, l.response_seconds, l.assigned_rep_id, l.assigned_at, l.contacted_at, l.reassignments, l.created_at,
              l.qualification, l.qualification_status, l.qualification_score, l.lost_reason
       FROM leads l WHERE l.id = $1 AND l.user_id = $2`, [req.params.id, userId]);
    if (!rows[0]) throw new InboundError(404, "Lead not found");
    const l = rows[0];
    const [touches, response, assignments] = await Promise.all([
      utcQuery(pool, `SELECT source_label, attribution, is_new, created_at FROM lead_touches WHERE lead_id = $1 AND user_id = $2 ORDER BY created_at`, [l.id, userId]),
      responseFor(userId, l.id),
      assignmentsFor(userId, l.id),
    ]);
    res.json({ success: true, data: {
      sourceType: l.source_type, sourceId: l.source_id, sourceLabel: l.source_label, attribution: l.attribution ?? {},
      conversationId: l.conversation_id, language: l.language, country: l.country, product: l.product, dealValue: l.deal_value == null ? null : Number(l.deal_value),
      firstResponseAt: l.first_response_at, firstResponseChannel: l.first_response_channel, responseSeconds: l.response_seconds,
      assignedRepId: l.assigned_rep_id, assignedAt: l.assigned_at, contactedAt: l.contacted_at, reassignments: l.reassignments, createdAt: l.created_at,
      touches: touches.rows.map((t) => ({ sourceLabel: t.source_label, attribution: t.attribution ?? {}, isNew: t.is_new, at: t.created_at })),
      response, assignments,
      qualification: { status: l.qualification_status, score: l.qualification_score, answers: l.qualification?.answers ?? {}, reasons: l.qualification?.reasons ?? [], disqualifiedBy: l.qualification?.disqualifiedBy ?? null },
      lostReason: l.lost_reason,
      alerts: (await utcQuery(pool, `SELECT rule, summary, created_at FROM lead_alerts WHERE lead_id = $1 AND user_id = $2 ORDER BY created_at`, [l.id, userId])).rows
        .map((a) => ({ rule: a.rule, summary: a.summary, at: a.created_at })),
    } });
  }));
  router.put("/leads/:id/lost-reason", wrap(async (req, res) => {
    if (!ID.test(req.params.id)) throw new InboundError(404, "Lead not found");
    let reason: string | null;
    try { reason = normalizeLostReason(req.body?.reason); } catch (e) { throw new InboundError(400, (e as FunnelInputError).message); }
    res.json({ success: true, data: await setLostReason(userIdOf(req), req.params.id, reason) });
  }));
  router.post("/leads/:id/qualification", wrap(async (req, res) => {
    const userId = userIdOf(req);
    if (!ID.test(req.params.id)) throw new InboundError(404, "Lead not found");
    // { key, value }: a staff answer; {}: read the conversations again now.
    const data = typeof req.body?.key === "string" ? await setAnswer(userId, req.params.id, req.body.key, req.body.value ?? null) : await qualifyLead(userId, req.params.id);
    if (!data) throw new InboundError(400, "Qualification is off (Lead intake → Qualification)");
    res.json({ success: true, data });
  }));
  router.post("/leads/:id/contacted", wrap(async (req, res) => { await markContacted(userIdOf(req), req.params.id); res.json({ success: true }); }));
  router.post("/leads/:id/assign", wrap(async (req, res) => { await assignManually(userIdOf(req), req.params.id, String(req.body?.repId ?? "")); res.json({ success: true }); }));
  return router;
}

// ── Public ───────────────────────────────────────────────────────────────────────────

/** Per source and caller, in memory: website forms 10 / 10 min per IP; webhooks 600 / min per source. */
const hits = new Map<string, number[]>();
function limited(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) { hits.set(key, list); return true; }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 50_000) hits.clear(); // bounded memory under abuse
  return false;
}

const publicError = (res: Response, e: any) => {
  const known = errorStatus(e);
  if (known) return res.status(known.status).json({ success: false, error: known.error });
  console.error("[Inbound public]", e);
  return res.status(500).json({ success: false, error: "Could not take the lead. Please try again." });
};

async function verifyTurnstile(secret: string, token: unknown, ip: string | undefined) {
  if (typeof token !== "string" || !token) return false;
  try {
    const body = new URLSearchParams({ secret, response: token, ...(ip ? { remoteip: ip } : {}) });
    const r = await fetch(process.env.TURNSTILE_VERIFY_URL || "https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body, signal: AbortSignal.timeout(10_000) });
    return (await r.json())?.success === true;
  } catch {
    return false;
  }
}

/** CORS for website forms: the source's allowed sites (any site when none is listed). */
function formCors(req: Request, res: Response, source: LeadSource | null) {
  const origin = req.headers.origin as string | undefined;
  if (origin && (!source || originAllowed(origin, source.allowedOrigins))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

export function createPublicLeadRoutes(): { v1: Router; webhook: Router; forms: Router } {
  // POST /api/v1/leads — API key (leads:write).
  const v1 = Router();
  v1.post("/", requireApiKeyScope("leads:write"), async (req: Request, res: Response) => {
    try {
      const userId = (req as AuthedRequest).userId!;
      const body = req.body ?? {};
      const source = typeof body.sourceId === "string" && body.sourceId ? await getSource(userId, body.sourceId) : await builtInSource(userId, "api");
      if (!source.enabled) throw new InboundError(400, "That lead source is switched off");
      const { sourceId: _ignored, ...lead } = body;
      const out = await ingestLead(userId, source, lead);
      res.status(out.created ? 201 : 200).json({ success: true, data: out });
    } catch (e) {
      publicError(res, e);
    }
  });

  // IND-02: GET /api/v1/leads (?filters=budget_aed:gte:1000000&limit) and /api/v1/leads/:id, with custom fields and their labels.
  v1.get("/", requireApiKeyScope("contacts:read"), async (req: Request, res: Response) => {
    try {
      const userId = (req as AuthedRequest).userId!;
      const { records, labelled } = await import("../custom-fields/service");
      const out = await records(userId, "lead", req.query);
      res.json({ success: true, data: await Promise.all(out.records.map(async (r) => ({ id: r.id, name: r.name, customFields: await labelled(userId, "lead", r.customFields) }))), filters: out.filters });
    } catch (e) {
      publicError(res, e);
    }
  });
  v1.get("/:id", requireApiKeyScope("contacts:read"), async (req: Request, res: Response) => {
    try {
      const userId = (req as AuthedRequest).userId!;
      const { CRMStorage } = await import("../storage/crm-storage");
      const lead = /^[0-9a-f-]{36}$/i.test(req.params.id) ? await CRMStorage.getLeadById(req.params.id, userId) : null;
      if (!lead) return res.status(404).json({ success: false, error: "Lead not found" });
      const { labelled } = await import("../custom-fields/service");
      res.json({ success: true, data: { ...lead, customFields: await labelled(userId, "lead", lead.customFields as Record<string, unknown> | null) } });
    } catch (e) {
      publicError(res, e);
    }
  });

  // POST /api/public/leads/:token — a webhook source (JSON or form-encoded).
  const webhook = Router();
  webhook.post("/:token", async (req: Request, res: Response) => {
    try {
      const found = await sourceByToken(req.params.token);
      if (!found || (found.source.kind !== "webhook" && found.source.kind !== "api")) return res.status(404).json({ success: false, error: "Unknown lead URL" });
      if (limited(`wh:${found.source.id}`, 600, 60_000)) return res.status(429).json({ success: false, error: "Too many leads at once. Please slow down." });
      const out = await ingestLead(found.source.userId, found.source, req.body ?? {});
      res.status(out.created ? 201 : 200).json({ success: true, data: { leadId: out.leadId, created: out.created } });
    } catch (e) {
      publicError(res, e);
    }
  });

  // GET / POST /api/public/lead-forms/:token — website forms.
  const forms = Router();
  forms.options("/:token", async (req: Request, res: Response) => {
    const found = await sourceByToken(req.params.token).catch(() => null);
    formCors(req, res, found?.source ?? null);
    res.sendStatus(204);
  });
  forms.get("/:token", async (req: Request, res: Response) => {
    const found = await sourceByToken(req.params.token).catch(() => null);
    formCors(req, res, found?.source ?? null);
    if (!found || found.source.kind !== "website_form") return res.status(404).json({ success: false, error: "Unknown form" });
    const s = found.source;
    res.setHeader("Cache-Control", "no-cache");
    res.json({ success: true, data: { form: s.formConfig, captchaSiteKey: s.captcha?.siteKey ?? null } });
  });
  forms.post("/:token", async (req: Request, res: Response) => {
    try {
      const found = await sourceByToken(req.params.token);
      formCors(req, res, found?.source ?? null);
      if (!found || found.source.kind !== "website_form") return res.status(404).json({ success: false, error: "Unknown form" });
      const s = found.source;
      const origin = (req.headers.origin as string | undefined) ?? (req.headers.referer as string | undefined) ?? null;
      if (!originAllowed(origin, s.allowedOrigins)) return res.status(403).json({ success: false, error: "This form can't be sent from this website" });
      const ip = req.ip ?? "unknown";
      if (limited(`form:${s.id}:${ip}`, 10, 10 * 60_000)) return res.status(429).json({ success: false, error: "Too many submissions. Please try again later." });
      const body = (req.body ?? {}) as Record<string, unknown>;
      const spam = looksLikeSpam(body);
      // Spam gets a normal-looking answer (bots learn nothing) and is not stored.
      if (spam) return res.status(200).json({ success: true, data: { message: s.formConfig?.successMessage ?? "Thanks!" } });
      if (s.captcha && !(await verifyTurnstile(found.captchaSecret ?? "", body["cf-turnstile-response"] ?? body._captcha, req.ip))) {
        return res.status(400).json({ success: false, error: "Please complete the captcha" });
      }
      const page = typeof body.page_url === "string" ? body.page_url : (req.headers.referer as string | undefined);
      const out = await ingestLead(s.userId, s, { ...body, page_url: page, form_name: body.form_name ?? s.name });
      res.status(201).json({ success: true, data: { message: s.formConfig?.successMessage ?? "Thanks!", redirectUrl: s.formConfig?.redirectUrl ?? null, created: out.created } });
    } catch (e) {
      publicError(res, e);
    }
  });

  return { v1, webhook, forms };
}
