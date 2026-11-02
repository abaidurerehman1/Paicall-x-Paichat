/**
 * PRO-01 API.
 *
 * Workspace (/api/prospecting, signed in, module "prospecting"):
 *   GET          /sources                  allowed sources only, with their conditions
 *   GET          /prospects  GET/DELETE /prospects/:id   records with every data point's source and date
 *   POST         /prospects/import         CSV of the workspace's own list (field "file")
 *   GET  POST    /suppressions             opt-outs (masked); POST /suppressions/import (CSV)
 *
 * Public (/api/public/prospecting): POST /opt-out { email?, phone?, website?, linkedin? } → platform-wide.
 *
 * Admin (/api/admin/prospecting):
 *   GET /sources   PUT /sources/:key        the source matrix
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
  approvePolicy, invalidatePolicyCache, listSources, policyStatus, ProspectPolicyError, sourceRow, SOURCE_CATEGORIES, SOURCE_STATUSES,
} from "./policy";
import { deleteProspect, getProspect, importProspects, listProspects } from "./records";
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
  if (!file) throw new ProspectPolicyError(400, "no_file", "Choose a CSV file");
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
  router.get("/sources", wrap(async (_req, res) => res.json({ success: true, data: (await listSources({ allowedOnly: true })).map(publicSource) })));

  router.get("/prospects", wrap(async (req, res) => {
    res.json({ success: true, ...(await listProspects(userIdOf(req), { page: Number(req.query.page) || 1 })) });
  }));
  router.get("/prospects/:id", wrap(async (req, res) => {
    const p = await getProspect(userIdOf(req), req.params.id);
    if (!p) throw new ProspectPolicyError(404, "not_found", "Prospect not found");
    res.json({ success: true, data: p });
  }));
  router.delete("/prospects/:id", wrap(async (req, res) => {
    if (!(await deleteProspect(userIdOf(req), req.params.id))) throw new ProspectPolicyError(404, "not_found", "Prospect not found");
    res.json({ success: true });
  }));
  router.post("/prospects/import", upload.single("file"), wrap(async (req, res) => {
    const file = fileOf(req);
    res.json({ success: true, data: await importProspects(userIdOf(req), file.buffer.toString("utf-8"), file.originalname.slice(0, 200)) });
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
    invalidatePolicyCache();
    res.json({ success: true, data: sourceRow(rows[0]) });
  }));

  router.get("/policy", read, wrap(async (_req, res) => res.json({ success: true, data: await policyStatus() })));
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
