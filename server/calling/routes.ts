/**
 * CAL-01 / CAL-02 API.
 *
 * Workspace (/api/calling, signed in):
 *   GET  PUT  /rules                     calling rules (hours, consent policy, disclosure, cap)
 *   GET       /countries                 country presets in force (read-only here)
 *   GET  POST /dnc   DELETE /dnc/:id     the workspace DNC list (search, page)
 *   POST      /dnc/import                CSV upload (field "file"; ?source=registry for registry files)
 *   GET       /dnc/export                CSV download
 *   GET       /events                    blocked / postponed dials (?campaignId=)
 *   GET       /campaigns/:id/preflight   DNC / consent summary before launch
 *
 * Admin (/api/admin/calling):
 *   GET  PUT  /countries[/:country]      country presets, legal sign-off
 *   GET  POST /dnc   DELETE /dnc/:id   POST /dnc/import   GET /dnc/export   platform-wide DNC list
 */
import { Router, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { pool } from "../db";
import { checkAdminOrTeamMember, requireAdminPermission } from "../middleware/admin-auth";
import { addDnc, DncError, exportDnc, importDnc, listDnc, removeDnc, type DncScope } from "./dnc";
import { campaignPreflight } from "./preflight";
import { callingRulesSchema, getCallingRules, saveCallingRules } from "./settings";
import { invalidateCountryRules } from "./compliance";
import { toMinutes } from "./window";
import { utcQuery } from "../utils/utc-query";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean };

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof HttpError || e instanceof DncError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ") });
    console.error("[Calling compliance]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new HttpError(401, "Authentication required");
  return req.userId;
}

function sendCsv(res: Response, name: string, csv: string) {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
  res.send(csv);
}

/** DNC list endpoints, shared by the workspace and the platform list. */
function dncRoutes(router: Router, scopeOf: (req: AuthedRequest) => DncScope, source: "manual" | "admin") {
  router.get("/dnc", wrap(async (req, res) => {
    res.json({ success: true, ...(await listDnc(scopeOf(req), {
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || 50,
    })) });
  }));
  router.post("/dnc", wrap(async (req, res) => {
    const phone = typeof req.body?.phone === "string" ? req.body.phone : "";
    const entry = await addDnc(scopeOf(req), phone, { source, reason: req.body?.reason ?? null, createdBy: req.userId ?? null });
    if (!entry) throw new HttpError(409, "This number is already on the list");
    res.status(201).json({ success: true, data: entry });
  }));
  router.delete("/dnc/:id", wrap(async (req, res) => {
    await removeDnc(scopeOf(req), req.params.id);
    res.json({ success: true });
  }));
  router.post("/dnc/import", upload.single("file"), wrap(async (req, res) => {
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) throw new HttpError(400, "Choose a CSV file");
    const kind = req.query.source === "registry" ? "registry" : "import";
    const result = await importDnc(scopeOf(req), file.buffer.toString("utf-8"), { source: kind, fileName: file.originalname, createdBy: req.userId ?? null });
    res.json({ success: true, data: result });
  }));
  router.get("/dnc/export", wrap(async (req, res) => {
    sendCsv(res, `do-not-call-${new Date().toISOString().slice(0, 10)}.csv`, await exportDnc(scopeOf(req)));
  }));
}

export function createCallingRoutes(): Router {
  const router = Router();

  router.get("/rules", wrap(async (req, res) => res.json({ success: true, data: await getCallingRules(userIdOf(req)) })));
  router.put("/rules", wrap(async (req, res) => {
    res.json({ success: true, data: await saveCallingRules(userIdOf(req), callingRulesSchema.parse(req.body)) });
  }));

  router.get("/countries", wrap(async (_req, res) => {
    const { rows } = await utcQuery(pool, `SELECT * FROM calling_country_rules ORDER BY name`);
    res.json({ success: true, data: rows.map(countryRow) });
  }));

  dncRoutes(router, (req) => userIdOf(req), "manual");

  router.get("/events", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const campaignId = typeof req.query.campaignId === "string" ? req.query.campaignId : null;
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    const { rows } = await utcQuery(pool,
      `SELECT id, phone, decision, reason, detail, purpose, campaign_id, contact_id, retry_at, created_at
       FROM call_compliance_events WHERE user_id = $1 AND ($2::varchar IS NULL OR campaign_id = $2)
       ORDER BY created_at DESC LIMIT ${limit}`,
      [userId, campaignId],
    );
    const summary = await utcQuery(pool,
      `SELECT decision, reason, count(*)::int AS n FROM call_compliance_events
       WHERE user_id = $1 AND ($2::varchar IS NULL OR campaign_id = $2) GROUP BY decision, reason`,
      [userId, campaignId],
    );
    res.json({
      success: true,
      data: rows.map((r: any) => ({
        id: r.id, phone: r.phone, decision: r.decision, reason: r.reason, detail: r.detail, purpose: r.purpose,
        campaignId: r.campaign_id, contactId: r.contact_id, retryAt: r.retry_at, createdAt: r.created_at,
      })),
      summary: summary.rows,
    });
  }));

  router.get("/campaigns/:id/preflight", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const { rows } = await utcQuery(pool, `SELECT id FROM campaigns WHERE id = $1 AND user_id = $2`, [req.params.id, userId]);
    if (!rows[0]) throw new HttpError(404, "Campaign not found");
    res.json({ success: true, data: await campaignPreflight(userId, req.params.id) });
  }));

  return router;
}

// ── Admin ────────────────────────────────────────────────────────────────────────────

function countryRow(r: any) {
  return {
    country: r.country, name: r.name, enabled: r.enabled, days: r.days, startTime: r.start_time, endTime: r.end_time,
    holidays: r.holidays ?? [], notes: r.notes, legalReviewed: r.legal_reviewed, reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at,
    updatedAt: r.updated_at,
  };
}

const hhmm = z.string().refine((v) => { try { toMinutes(v); return true; } catch { return false; } }, "Use HH:MM");
const countrySchema = z.object({
  name: z.string().trim().min(1).max(100),
  enabled: z.boolean(),
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  startTime: hhmm,
  endTime: hhmm,
  holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Holidays are YYYY-MM-DD")).max(400),
  notes: z.string().max(2000).nullable().optional(),
  /** Set when the compliance owner signs the preset off; clearing it withdraws the sign-off. */
  legalReviewed: z.boolean(),
  reviewedBy: z.string().trim().max(200).nullable().optional(),
});

export function createAdminCallingRoutes(): Router {
  const router = Router();
  router.use(checkAdminOrTeamMember as any);
  const read = requireAdminPermission("settings", "edit_settings", "read") as any;
  const write = requireAdminPermission("settings", "edit_settings", "update") as any;

  router.get("/countries", read, wrap(async (_req, res) => {
    const { rows } = await utcQuery(pool, `SELECT * FROM calling_country_rules ORDER BY name`);
    res.json({ success: true, data: rows.map(countryRow) });
  }));
  router.put("/countries/:country", write, wrap(async (req, res) => {
    const country = req.params.country.toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) throw new HttpError(400, "Country must be a 2-letter ISO code");
    const b = countrySchema.parse(req.body);
    if (b.legalReviewed && !b.reviewedBy) throw new HttpError(400, "Enter who reviewed this preset");
    const { rows } = await utcQuery(pool,
      `INSERT INTO calling_country_rules (country, name, enabled, days, start_time, end_time, holidays, notes, legal_reviewed, reviewed_by, reviewed_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $9 THEN now() END, now())
       ON CONFLICT (country) DO UPDATE SET
         name = EXCLUDED.name, enabled = EXCLUDED.enabled, days = EXCLUDED.days, start_time = EXCLUDED.start_time,
         end_time = EXCLUDED.end_time, holidays = EXCLUDED.holidays, notes = EXCLUDED.notes,
         legal_reviewed = EXCLUDED.legal_reviewed,
         reviewed_by = CASE WHEN EXCLUDED.legal_reviewed THEN EXCLUDED.reviewed_by END,
         -- Any change to the rule itself needs a new sign-off date.
         reviewed_at = CASE WHEN EXCLUDED.legal_reviewed THEN now() END,
         updated_at = now()
       RETURNING *`,
      [country, b.name, b.enabled, Array.from(new Set(b.days)).sort(), b.startTime, b.endTime, Array.from(new Set(b.holidays)).sort(), b.notes ?? null, b.legalReviewed, b.reviewedBy ?? null],
    );
    invalidateCountryRules();
    res.json({ success: true, data: countryRow(rows[0]) });
  }));
  router.delete("/countries/:country", write, wrap(async (req, res) => {
    await utcQuery(pool, `DELETE FROM calling_country_rules WHERE country = $1`, [req.params.country.toUpperCase()]);
    invalidateCountryRules();
    res.json({ success: true });
  }));

  router.use("/dnc", read);
  router.post("/dnc", write);
  router.delete("/dnc/:id", write);
  router.post("/dnc/import", write);
  dncRoutes(router, () => null, "admin");
  return router;
}

