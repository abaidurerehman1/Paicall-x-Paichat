/**
 * PRO-01 / PRO-02 / PRO-03 / PRO-04 API.
 *
 * Workspace (/api/prospecting, signed in, module "prospecting"):
 *   GET          /sources                  allowed sources only, with their conditions and whether they are connected
 *   GET          /prospects?filters        review list (status, source, area, city, country, propertyType, bedrooms,
 *                                          listingType, price, industry, reachable, q, field+value, searchId; sort, page)
 *   GET          /prospects/export.csv?filters
 *   POST         /prospects/status         { ids | filters, status, note? }  bulk approve / reject / review …
 *   POST         /prospects/merge          { keepId, ids }
 *   GET PUT DELETE /prospects/:id          details, history and next action; PUT edits fields (source "typed in by you")
 *   POST         /prospects/:id/enrich     find a business email (B2B provider)
 *   GET          /prospects/:id/live       a Google place's live details (not stored)
 *   POST         /prospects/live-names     { ids } → { [id]: name } for Google places, live (not stored; max 50)
 *   POST         /prospects/import         CSV / Excel of the workspace's own list (field "file")
 *   POST         /briefs/interpret         { brief } → criteria, offer, sources (nothing saved)
 *   GET POST     /searches                 POST { name?, brief?, criteria, sourceKeys, intent?, run? }
 *   GET PUT DELETE /searches/:id           POST /searches/:id/run | /cancel | /import (file)
 *   POST PUT     /searches/:id/draft       generate / edit the draft campaign (agent, script, proposal, sequence)
 *   POST         /searches/:id/campaign    { callCampaignId?, whatsappTemplate?, fromPhoneNumberId?, draft? } → prospect campaign
 *   GET          /usage?months             the workspace's usage per source and month, and the credit balance
 *   GET POST     /research                 PRO-05 jobs (?searchId); POST { prospectIds?, domains?, searchId?, minConfidence? }
 *   GET          /research/:id · POST /research/:id/stop
 *   GET          /research-findings?status&jobId&searchId · POST /research-findings/decide { ids, decision: accept | reject }
 *   GET PUT      /reply-policy             PRO-07: what the AI does with prospects' replies
 *   GET  POST    /suppressions             opt-outs (masked); POST /suppressions/import (CSV)
 *
 * Public (/api/public/prospecting): POST /opt-out { email?, phone?, website?, linkedin? } → platform-wide.
 *
 * Admin (/api/admin/prospecting):
 *   GET /sources   PUT /sources/:key        the source matrix, prices and connector settings (API key write-only)
 *   GET /usage?months                       usage per workspace, source and month
 *   GET /policy    POST /policy/approve     sign-off by business owner / legal advisor
 *   GET POST /blocked-domains   DELETE /blocked-domains/:domain
 *   GET POST /suppressions                  platform-wide opt-outs
 */
import { Router, type Request, type Response } from "express";
import multer from "multer";
import Papa from "papaparse";
import { z } from "zod";
import { pool } from "../db";
import { checkAdminOrTeamMember, requireAdminPermission } from "../middleware/admin-auth";
import { strictRateLimiter } from "../middleware/rateLimiter";
import {
  approvePolicy, invalidatePolicyCache, isRetiredSource, listSources, policyStatus, ProspectPolicyError, sourceRow, SOURCE_CATEGORIES, SOURCE_STATUSES,
} from "./policy";
import {
  deleteProspect, editProspect, exportProspects, filtersFrom, getProspect, importProspectFile, listProspects, mergeProspects, setStatus,
} from "./records";
import {
  cancelSearch, createCampaignFromDraft, createSearch, deleteSearch, enrichProspect, generateDraft, getSearch, importIntoSearch, interpretBrief,
  listSearches, liveDetails, liveNames, runSearch, searchableSources, updateDraft, updateSearch,
} from "./searches";
import { creditBalance, usageReport } from "./metering";
import { createResearchJob, decideFindings, getResearchJob, listFindings, listResearchJobs, stopResearchJob } from "./research";
import { getReplyPolicy, saveReplyPolicy } from "./replies";
import { encrypt } from "../integrations/crypto";
import { clearFeedCache } from "./connectors/property-feed";
import { identifiersFromBody, identifiersFromRows, listSuppressions, suppress, SuppressionInputError, type SuppressionScope } from "./suppression";
import { normalizeDomain } from "./identity";
import { utcQuery } from "../utils/utc-query";

type AuthedRequest = Request & { userId?: string };
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof ProspectPolicyError) return res.status(e.status).json({ success: false, error: e.message, code: e.code });
    if (e instanceof SuppressionInputError) return res.status(400).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ") });
    console.error("[Prospecting]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new ProspectPolicyError(401, "unauthorized", "Authentication required");
  return req.userId;
}

const fileOf = (req: Request) => {
  const file = (req as any).file as Express.Multer.File | undefined;
  if (!file) throw new ProspectPolicyError(400, "no_file", "Choose a CSV or Excel file");
  return file;
};


function suppressionRoutes(router: Router, scopeOf: (req: AuthedRequest) => SuppressionScope, source: "manual" | "admin") {
  router.get("/suppressions", wrap(async (req, res) => {
    res.json({ success: true, ...(await listSuppressions(scopeOf(req), {
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      page: Number(req.query.page) || 1,
    })) });
  }));
  router.post("/suppressions", wrap(async (req, res) => {
    const ids = identifiersFromBody(req.body);
    if (!ids.length) throw new ProspectPolicyError(400, "no_identifier", "Enter an email, phone, website or LinkedIn URL");
    const result = await suppress(scopeOf(req), ids, { source, reason: req.body?.reason ?? null });
    if (!result.added && !result.alreadySuppressed) throw new ProspectPolicyError(400, "invalid_identifier", "That doesn't look like a valid email, phone, website or LinkedIn URL");
    res.status(201).json({ success: true, data: result });
  }));
  router.post("/suppressions/import", upload.single("file"), wrap(async (req, res) => {
    const parsed = Papa.parse<Record<string, string>>(fileOf(req).buffer.toString("utf-8").replace(/^﻿/, ""), { header: true, skipEmptyLines: true });
    const ids = identifiersFromRows(parsed.data);
    if (!ids.length) throw new ProspectPolicyError(400, "no_identifier", "Use columns named email, phone, website / domain or linkedin");
    res.json({ success: true, data: await suppress(scopeOf(req), ids, { source: "import", reason: req.body?.reason ?? null }) });
  }));
}

// ── Workspace ────────────────────────────────────────────────────────────────────────

function publicSource(s: Awaited<ReturnType<typeof listSources>>[number]) {
  return {
    key: s.key, name: s.name, category: s.category, accessMethod: s.accessMethod, conditions: s.conditions,
    industries: s.industries, regions: s.regions, fieldRetention: s.fieldRetention, ratePerMinute: s.ratePerMinute, ratePerDay: s.ratePerDay,
    personalData: s.personalData, termsUrl: s.termsUrl,
  };
}

export function createProspectingRoutes(): Router {
  const router = Router();

  // Only sources the policy allows are ever offered to a workspace.
  router.get("/sources", wrap(async (_req, res) => {
    const connected = new Map((await searchableSources()).map((s) => [s.key, s]));
    res.json({ success: true, data: (await listSources({ allowedOnly: true })).map((s) => ({
      ...publicSource(s), available: connected.get(s.key)?.available ?? false, creditsPerCall: s.creditsPerCall, creditsPerResult: s.creditsPerResult,
    })) });
  }));

  // PRO-02: the review screen
  router.get("/prospects", wrap(async (req, res) => {
    res.json({ success: true, ...(await listProspects(userIdOf(req), {
      page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 50, filters: filtersFrom(req.query as any), sort: String(req.query.sort ?? ""),
    })) });
  }));
  router.get("/prospects/export.csv", wrap(async (req, res) => {
    const csv = await exportProspects(userIdOf(req), filtersFrom(req.query as any));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="prospects-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(`﻿${csv}`);
  }));
  router.post("/prospects/status", wrap(async (req, res) => {
    const b = req.body ?? {};
    const sel = Array.isArray(b.ids) ? { ids: b.ids } : b.filters && typeof b.filters === "object" ? { filters: filtersFrom(b.filters) } : {};
    res.json({ success: true, data: await setStatus(userIdOf(req), sel, String(b.status ?? ""), b.note ? String(b.note).slice(0, 500) : null) });
  }));
  router.post("/prospects/merge", wrap(async (req, res) => {
    res.json({ success: true, data: await mergeProspects(userIdOf(req), String(req.body?.keepId ?? ""), req.body?.ids) });
  }));
  router.post("/prospects/import", upload.single("file"), wrap(async (req, res) => {
    const file = fileOf(req);
    res.json({ success: true, data: await importProspectFile(userIdOf(req), file.buffer, file.originalname.slice(0, 200)) });
  }));
  router.get("/prospects/:id", wrap(async (req, res) => {
    const p = await getProspect(userIdOf(req), req.params.id);
    if (!p) throw new ProspectPolicyError(404, "not_found", "Prospect not found");
    res.json({ success: true, data: p });
  }));
  router.put("/prospects/:id", wrap(async (req, res) => {
    res.json({ success: true, data: await editProspect(userIdOf(req), req.params.id, req.body?.fields ?? {}) });
  }));
  router.delete("/prospects/:id", wrap(async (req, res) => {
    if (!(await deleteProspect(userIdOf(req), req.params.id))) throw new ProspectPolicyError(404, "not_found", "Prospect not found");
    res.json({ success: true });
  }));
  // PRO-04: enrichment and live details
  router.post("/prospects/:id/enrich", wrap(async (req, res) => res.json({ success: true, data: await enrichProspect(userIdOf(req), req.params.id) })));
  router.get("/prospects/:id/live", wrap(async (req, res) => res.json({ success: true, data: await liveDetails(userIdOf(req), req.params.id) })));
  router.post("/prospects/live-names", wrap(async (req, res) => res.json({ success: true, data: await liveNames(userIdOf(req), req.body?.ids) })));

  // PRO-03: the brief; PRO-02: searches
  router.post("/briefs/interpret", wrap(async (req, res) => res.json({ success: true, data: await interpretBrief(userIdOf(req), req.body?.brief) })));
  router.get("/searches", wrap(async (req, res) => res.json({ success: true, data: await listSearches(userIdOf(req)) })));
  router.post("/searches", wrap(async (req, res) => res.status(201).json({ success: true, data: await createSearch(userIdOf(req), req.body ?? {}) })));
  router.get("/searches/:id", wrap(async (req, res) => res.json({ success: true, data: await getSearch(userIdOf(req), req.params.id) })));
  router.put("/searches/:id", wrap(async (req, res) => res.json({ success: true, data: await updateSearch(userIdOf(req), req.params.id, req.body ?? {}) })));
  router.delete("/searches/:id", wrap(async (req, res) => res.json({ success: true, data: await deleteSearch(userIdOf(req), req.params.id) })));
  router.post("/searches/:id/run", wrap(async (req, res) => res.json({ success: true, data: await runSearch(userIdOf(req), req.params.id) })));
  router.post("/searches/:id/cancel", wrap(async (req, res) => res.json({ success: true, data: await cancelSearch(userIdOf(req), req.params.id) })));
  router.post("/searches/:id/import", upload.single("file"), wrap(async (req, res) => {
    res.json({ success: true, data: await importIntoSearch(userIdOf(req), req.params.id, fileOf(req)) });
  }));
  router.post("/searches/:id/draft", wrap(async (req, res) => res.json({ success: true, data: await generateDraft(userIdOf(req), req.params.id) })));
  router.put("/searches/:id/draft", wrap(async (req, res) => res.json({ success: true, data: await updateDraft(userIdOf(req), req.params.id, req.body ?? {}) })));
  router.post("/searches/:id/campaign", wrap(async (req, res) => res.status(201).json({ success: true, data: await createCampaignFromDraft(userIdOf(req), req.params.id, req.body ?? {}) })));

  // PRO-05: web research
  router.get("/research", wrap(async (req, res) => res.json({ success: true, data: await listResearchJobs(userIdOf(req), typeof req.query.searchId === "string" ? req.query.searchId : null) })));
  router.post("/research", wrap(async (req, res) => res.status(201).json({ success: true, data: await createResearchJob(userIdOf(req), req.body ?? {}) })));
  router.get("/research/:id", wrap(async (req, res) => res.json({ success: true, data: await getResearchJob(userIdOf(req), req.params.id) })));
  router.post("/research/:id/stop", wrap(async (req, res) => res.json({ success: true, data: await stopResearchJob(userIdOf(req), req.params.id) })));
  router.get("/research-findings", wrap(async (req, res) => res.json({ success: true, data: await listFindings(userIdOf(req), req.query) })));
  router.post("/research-findings/decide", wrap(async (req, res) => res.json({ success: true, data: await decideFindings(userIdOf(req), req.body?.ids, req.body?.decision) })));
  // PRO-07: reply handling policy
  router.get("/reply-policy", wrap(async (req, res) => res.json({ success: true, data: await getReplyPolicy(userIdOf(req)) })));
  router.put("/reply-policy", wrap(async (req, res) => res.json({ success: true, data: await saveReplyPolicy(userIdOf(req), req.body ?? {}) })));

  // PRO-04: usage and cost
  router.get("/usage", wrap(async (req, res) => {
    const userId = userIdOf(req);
    res.json({ success: true, data: { balance: await creditBalance(userId), rows: await usageReport({ userId, months: Number(req.query.months) || 3 }) } });
  }));

  suppressionRoutes(router, (req) => userIdOf(req), "manual");
  return router;
}

/** Anyone may ask not to be prospected; it applies in every workspace. */
export function createPublicProspectingRoutes(): Router {
  const router = Router();
  router.post("/opt-out", strictRateLimiter, wrap(async (req, res) => {
    const ids = identifiersFromBody(req.body);
    if (!ids.length) throw new ProspectPolicyError(400, "no_identifier", "Enter your email, phone number, website or LinkedIn profile");
    const result = await suppress(null, ids, { source: "public_request", reason: "Opt-out request" });
    if (!result.added && !result.alreadySuppressed) throw new ProspectPolicyError(400, "invalid_identifier", "Please check the details you entered");
    // Same answer either way: don't reveal whether we held anything about them.
    res.json({ success: true, message: "Done. You will not be contacted through our prospecting tools." });
  }));
  return router;
}

// ── Admin ────────────────────────────────────────────────────────────────────────────

const retentionSchema = z.record(z.string().min(1).max(50), z.number().int().min(0).max(3650).nullable());
const sourceSchema = z.object({
  name: z.string().trim().min(1).max(200),
  category: z.enum(SOURCE_CATEGORIES),
  status: z.enum(SOURCE_STATUSES),
  accessMethod: z.string().max(1000).nullable().optional(),
  industries: z.array(z.string().trim().min(1).max(50)).max(50).default([]),
  regions: z.array(z.string().trim().regex(/^[A-Za-z]{2}$/, "Regions are 2-letter country codes")).max(250).default([]),
  domains: z.array(z.string().trim().min(3).max(200)).max(50).default([]),
  termsUrl: z.string().url().max(500).nullable().optional(),
  termsCheckedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  robotsNote: z.string().max(1000).nullable().optional(),
  conditions: z.string().max(2000).nullable().optional(),
  fieldRetention: retentionSchema.default({ "*": null }),
  ratePerMinute: z.number().int().min(1).max(100000).nullable().optional(),
  ratePerDay: z.number().int().min(1).max(10000000).nullable().optional(),
  personalData: z.boolean().default(false),
  notes: z.string().max(2000).nullable().optional(),
  // PRO-04: prices and the connector. apiKey: a new key; "" or absent keeps the stored one; null removes it.
  creditsPerCall: z.number().min(0).max(1000).optional(),
  creditsPerResult: z.number().min(0).max(1000).optional(),
  costPerCallUsd: z.number().min(0).max(1000).nullable().optional(),
  apiKey: z.string().max(500).nullable().optional(),
  connectorConfig: z.object({
    url: z.string().url().max(1000).optional().or(z.literal("")),
    format: z.enum(["json", "csv", ""]).optional(),
    itemsPath: z.string().max(200).optional(),
    authHeader: z.string().regex(/^[A-Za-z0-9-]{0,60}$/).optional(),
    mapping: z.record(z.string().min(1).max(40), z.string().min(1).max(200)).optional(),
  }).optional(),
});

export function createAdminProspectingRoutes(): Router {
  const router = Router();
  router.use(checkAdminOrTeamMember as any);
  const read = requireAdminPermission("settings", "edit_settings", "read") as any;
  const write = requireAdminPermission("settings", "edit_settings", "update") as any;

  router.get("/sources", read, wrap(async (_req, res) => res.json({ success: true, data: await listSources({ allowedOnly: false }) })));
  router.put("/sources/:key", write, wrap(async (req, res) => {
    const key = req.params.key.toLowerCase();
    if (!/^[a-z0-9_]{2,60}$/.test(key)) throw new ProspectPolicyError(400, "invalid_key", "Keys are lower-case letters, digits and _");
    if (isRetiredSource(key)) throw new ProspectPolicyError(404, "unknown_source", "This source is no longer used");
    const b = sourceSchema.parse(req.body);
    if (!Object.prototype.hasOwnProperty.call(b.fieldRetention, "*")) b.fieldRetention["*"] = null;
    const domains = b.domains.map((d) => normalizeDomain(d)).filter((d): d is string => !!d);
    const { rows } = await utcQuery(pool,
      `INSERT INTO prospect_sources (key, name, category, status, access_method, industries, regions, domains, terms_url, terms_checked_at,
                                     robots_note, conditions, field_retention, rate_per_minute, rate_per_day, personal_data, notes, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, now())
       ON CONFLICT (key) DO UPDATE SET
         name = EXCLUDED.name, category = EXCLUDED.category, status = EXCLUDED.status, access_method = EXCLUDED.access_method,
         industries = EXCLUDED.industries, regions = EXCLUDED.regions, domains = EXCLUDED.domains, terms_url = EXCLUDED.terms_url,
         terms_checked_at = EXCLUDED.terms_checked_at, robots_note = EXCLUDED.robots_note, conditions = EXCLUDED.conditions,
         field_retention = EXCLUDED.field_retention, rate_per_minute = EXCLUDED.rate_per_minute, rate_per_day = EXCLUDED.rate_per_day,
         personal_data = EXCLUDED.personal_data, notes = EXCLUDED.notes, updated_at = now()
       RETURNING *`,
      [key, b.name, b.category, b.status, b.accessMethod ?? null, b.industries, b.regions.map((r) => r.toUpperCase()), domains,
       b.termsUrl ?? null, b.termsCheckedAt ?? null, b.robotsNote ?? null, b.conditions ?? null, JSON.stringify(b.fieldRetention),
       b.ratePerMinute ?? null, b.ratePerDay ?? null, b.personalData, b.notes ?? null],
    );
    // PRO-04: prices and connector settings (only the fields sent change; the API key is stored encrypted).
    const sets: string[] = [];
    const params: unknown[] = [key];
    const set = (col: string, v: unknown) => { params.push(v); sets.push(`${col} = $${params.length}`); };
    if (b.creditsPerCall !== undefined) set("credits_per_call", b.creditsPerCall);
    if (b.creditsPerResult !== undefined) set("credits_per_result", b.creditsPerResult);
    if (b.costPerCallUsd !== undefined) set("cost_per_call_usd", b.costPerCallUsd);
    if (b.apiKey === null) set("api_key_enc", null);
    else if (b.apiKey && b.apiKey.trim()) set("api_key_enc", encrypt(b.apiKey.trim()));
    if (b.connectorConfig !== undefined) set("connector_config", JSON.stringify(Object.fromEntries(Object.entries(b.connectorConfig).filter(([, v]) => v !== "" && v !== undefined))));
    const final = sets.length
      ? (await utcQuery(pool, `UPDATE prospect_sources SET ${sets.join(", ")}, updated_at = now() WHERE key = $1 RETURNING *`, params)).rows[0]
      : rows[0];
    invalidatePolicyCache();
    clearFeedCache();
    res.json({ success: true, data: sourceRow(final) });
  }));

  router.get("/policy", read, wrap(async (_req, res) => res.json({ success: true, data: await policyStatus() })));
  router.get("/usage", read, wrap(async (req, res) => res.json({ success: true, data: await usageReport({ userId: null, months: Number(req.query.months) || 3 }) })));
  router.post("/policy/approve", write, wrap(async (req, res) => {
    res.json({ success: true, data: await approvePolicy(String(req.body?.role ?? ""), String(req.body?.name ?? ""), req.body?.note ?? null, req.userId ?? null) });
  }));

  router.get("/blocked-domains", read, wrap(async (_req, res) => {
    const { rows } = await utcQuery(pool, `SELECT domain, reason, created_at FROM prospect_blocked_domains ORDER BY domain`);
    res.json({ success: true, data: rows.map((r: any) => ({ domain: r.domain, reason: r.reason, createdAt: r.created_at })) });
  }));
  router.post("/blocked-domains", write, wrap(async (req, res) => {
    const domain = normalizeDomain(String(req.body?.domain ?? ""));
    const reason = String(req.body?.reason ?? "").trim();
    if (!domain) throw new ProspectPolicyError(400, "invalid_domain", "Enter a domain such as example.com");
    if (!reason) throw new ProspectPolicyError(400, "reason_required", "Say why the domain is blocked");
    await utcQuery(pool, `INSERT INTO prospect_blocked_domains (domain, reason) VALUES ($1, $2) ON CONFLICT (domain) DO UPDATE SET reason = EXCLUDED.reason`, [domain, reason.slice(0, 500)]);
    invalidatePolicyCache();
    res.status(201).json({ success: true, data: { domain, reason } });
  }));
  router.delete("/blocked-domains/:domain", write, wrap(async (req, res) => {
    await utcQuery(pool, `DELETE FROM prospect_blocked_domains WHERE domain = $1`, [req.params.domain.toLowerCase()]);
    invalidatePolicyCache();
    res.json({ success: true });
  }));

  router.use("/suppressions", read);
  router.post("/suppressions", write);
  router.post("/suppressions/import", write);
  suppressionRoutes(router, () => null, "admin");
  return router;
}
