/**
 * FIN-01 API, under /api/finance (signed in, module "finance").
 *
 *   GET POST     /records                   ?type=a,b&status&direction&propertyId&supplierId&ownerId&ticketId&contactId&category&from&to&q&limit&offset
 *                                           → { records, totals, hasMore } / create (with parentId it follows that record)
 *   GET PATCH    /records/:id               record + linked chain + history + balance + what can be done next / wording only
 *   POST         /records/:id/status        { status, note? }   approve / reject a quote, void, cancel, confirm
 *   POST         /records/:id/attachments   multipart "file";   GET DELETE /records/:id/attachments/:fileId
 *   GET          /lookups                   properties, owners and suppliers for filters and forms
 *
 *   FIN-03 (team permission "Approvals" for team members):
 *   GET          /approvals                 needs approval / approved / invoiced / paid, with totals and the bulk limit
 *   POST         /approvals/approve         { kind: request | quote, id, optionId? }
 *   POST         /approvals/bulk            { items: [{ kind, id }] } → approved within the bulk limit, the rest skipped with why
 *   PUT          /approvals/settings        { bulkApproveLimit: number | null }   (owner)
 *
 *   FIN-04:
 *   GET          /reports                   ?from&to&groupBy=property,month&propertyId&ownerId&supplierId&category → rows, totals
 *   GET          /reports/entries           same + key_<dimension>=<id>&currency → the records behind a row
 *   GET          /reports/export            same + format=csv|xlsx → file
 *   GET PUT      /reports/schedule          { enabled, recipients[], groupBy[] } — monthly email with the Excel report
 *   POST         /reports/send              { month } — send it now
 *
 *   FIN-05:
 *   GET          /checks                    ?status=open|resolved|dismissed|all → flags + counts
 *   POST         /checks/run                run the checks now
 *   POST         /checks/:id/resolve        { note? }   POST /checks/:id/dismiss { note }   POST /checks/:id/reopen
 *   GET PUT      /checks/settings           { missingInvoiceDays, duplicateWindowDays, digest }
 *   GET POST     /checks/budgets            { propertyId?, category?, monthlyAmount, currency? };  DELETE /checks/budgets/:id
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { CHILD_TYPES, MANUAL_TRANSITIONS, canFollow } from "@shared/finance";
import {
  FinanceError, balanceOf, createRecord, getRecord, linkedRecords, listRecords, recordHistory, setStatus, updateRecord, type FinanceActor,
} from "./records";
import { addAttachment, receiveAttachment, removeAttachment, sendAttachment } from "./attachments";
import { FileError } from "../files/private-files";
import { ApprovalError } from "../approvals/service";
import { approvalsBoard, approveItem, bulkApprove, saveBulkLimit, type ApproverActor } from "./approvals";
import { entriesFor, report, reportEntries, reportQuery } from "./reports";
import { reportSheets, toCsv, toXlsx } from "./export";
import { getReportSchedule, saveReportSchedule, sendMonthlyReport } from "./report-jobs";
import { MONTH } from "../holiday-homes/owner-statements";
import { decideFlag, deleteBudget, getCheckSettings, listBudgets, listFlags, reopenFlag, runChecks, saveBudget, saveCheckSettings } from "./checks";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId: string } };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof FinanceError || e instanceof FileError || e instanceof ApprovalError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => (x.path.length ? `${x.path.join(".")}: ${x.message}` : x.message)).join("; ") });
    console.error("[Finance]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new FinanceError(401, "Authentication required");
  return req.userId;
}
const actorOf = (req: AuthedRequest): FinanceActor => (req.isTeamMember && req.teamMember?.memberId ? { type: "team_member", id: req.teamMember.memberId } : { type: "user", id: req.userId ?? null });
const approverOf = (req: AuthedRequest): ApproverActor => (req.isTeamMember && req.teamMember?.memberId ? { type: "team_member", id: req.teamMember.memberId } : { type: "user", id: userIdOf(req) });
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

export function createFinanceRoutes(): Router {
  const router = Router();

  router.get("/records", wrap(async (req, res) => {
    const q = req.query;
    res.json({ success: true, data: await listRecords(userIdOf(req), {
      type: str(q.type), status: str(q.status), direction: str(q.direction), propertyId: str(q.propertyId), supplierId: str(q.supplierId),
      ownerId: str(q.ownerId), ticketId: str(q.ticketId), contactId: str(q.contactId), category: str(q.category), from: str(q.from), to: str(q.to),
      q: str(q.q), limit: Number(q.limit) || undefined, offset: Number(q.offset) || undefined,
    }) });
  }));
  router.post("/records", wrap(async (req, res) => res.status(201).json({ success: true, data: await createRecord(userIdOf(req), req.body, actorOf(req)) })));

  router.get("/records/:id", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const record = await getRecord(userId, req.params.id);
    const [linked, history] = await Promise.all([linkedRecords(userId, record.id), recordHistory(userId, record.id)]);
    const canPay = ["invoice", "expense", "payment"].includes(record.type);
    res.json({ success: true, data: {
      record, linked, history,
      balance: canPay ? await balanceOf(record) : null,
      nextStatuses: MANUAL_TRANSITIONS[record.type][record.status] ?? [],
      canAdd: CHILD_TYPES[record.type].filter((t) => !canFollow(record, t)),
    } });
  }));
  router.patch("/records/:id", wrap(async (req, res) => res.json({ success: true, data: await updateRecord(userIdOf(req), req.params.id, req.body, actorOf(req)) })));
  router.post("/records/:id/status", wrap(async (req, res) => res.json({ success: true, data: await setStatus(userIdOf(req), req.params.id, req.body, actorOf(req)) })));

  router.post("/records/:id/attachments", receiveAttachment(), wrap(async (req, res) => {
    res.status(201).json({ success: true, data: await addAttachment(userIdOf(req), req.params.id, (req as any).file, actorOf(req)) });
  }));
  router.get("/records/:id/attachments/:fileId", wrap(async (req, res) => sendAttachment(userIdOf(req), req.params.id, req.params.fileId, res)));
  router.delete("/records/:id/attachments/:fileId", wrap(async (req, res) => {
    await removeAttachment(userIdOf(req), req.params.id, req.params.fileId, actorOf(req));
    res.json({ success: true });
  }));

  router.get("/approvals", wrap(async (req, res) => res.json({ success: true, data: await approvalsBoard(userIdOf(req)) })));
  router.post("/approvals/approve", wrap(async (req, res) => {
    const item = z.object({ kind: z.enum(["request", "quote"]), id: z.string().uuid(), optionId: z.string().max(40).nullable().optional() }).parse(req.body ?? {});
    await approveItem(userIdOf(req), item, approverOf(req));
    res.json({ success: true, data: await approvalsBoard(userIdOf(req)) });
  }));
  router.post("/approvals/bulk", wrap(async (req, res) => {
    const result = await bulkApprove(userIdOf(req), req.body, approverOf(req));
    res.json({ success: true, data: { ...result, board: await approvalsBoard(userIdOf(req)) } });
  }));
  router.put("/approvals/settings", wrap(async (req, res) => {
    if (req.isTeamMember) throw new FinanceError(403, "Only the account owner can change the bulk approval limit");
    res.json({ success: true, data: await saveBulkLimit(userIdOf(req), req.body) });
  }));
  router.get("/reports", wrap(async (req, res) => res.json({ success: true, data: await report(userIdOf(req), req.query) })));
  router.get("/reports/entries", wrap(async (req, res) => res.json({ success: true, data: await entriesFor(userIdOf(req), req.query as Record<string, unknown>) })));
  router.get("/reports/export", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const r = await report(userId, req.query);
    const entries = await reportEntries(userId, reportQuery.parse(req.query));
    const sheets = reportSheets(r, entries);
    const name = `finance-report-${r.from}-to-${r.to}`;
    if (req.query.format === "csv") {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${name}.csv"`);
      return res.send(toCsv(sheets[0].rows));
    }
    if (req.query.format !== "xlsx") throw new FinanceError(400, "format is csv or xlsx");
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${name}.xlsx"`);
    res.send(await toXlsx(sheets));
  }));
  router.get("/reports/schedule", wrap(async (req, res) => res.json({ success: true, data: await getReportSchedule(userIdOf(req)) })));
  router.put("/reports/schedule", wrap(async (req, res) => {
    if (req.isTeamMember) throw new FinanceError(403, "Only the account owner can change the report email");
    res.json({ success: true, data: await saveReportSchedule(userIdOf(req), req.body) });
  }));
  router.post("/reports/send", wrap(async (req, res) => {
    const month = String(req.body?.month ?? "");
    if (!MONTH.test(month)) throw new FinanceError(400, "month is YYYY-MM");
    const schedule = await getReportSchedule(userIdOf(req));
    if (!schedule.recipients.length) throw new FinanceError(400, "Add the email addresses first");
    res.json({ success: true, data: { result: await sendMonthlyReport(userIdOf(req), month, schedule) } });
  }));
  router.get("/checks", wrap(async (req, res) => res.json({ success: true, data: await listFlags(userIdOf(req), str(req.query.status) ?? "open") })));
  router.post("/checks/run", wrap(async (req, res) => res.json({ success: true, data: await runChecks(userIdOf(req)) })));
  router.get("/checks/settings", wrap(async (req, res) => res.json({ success: true, data: await getCheckSettings(userIdOf(req)) })));
  router.put("/checks/settings", wrap(async (req, res) => res.json({ success: true, data: await saveCheckSettings(userIdOf(req), req.body) })));
  router.get("/checks/budgets", wrap(async (req, res) => res.json({ success: true, data: await listBudgets(userIdOf(req)) })));
  router.post("/checks/budgets", wrap(async (req, res) => res.status(201).json({ success: true, data: { id: await saveBudget(userIdOf(req), req.body) } })));
  router.delete("/checks/budgets/:id", wrap(async (req, res) => { await deleteBudget(userIdOf(req), req.params.id); res.json({ success: true }); }));
  router.post("/checks/:id/resolve", wrap(async (req, res) => res.json({ success: true, data: await decideFlag(userIdOf(req), req.params.id, "resolved", req.body, actorOf(req)) })));
  router.post("/checks/:id/dismiss", wrap(async (req, res) => res.json({ success: true, data: await decideFlag(userIdOf(req), req.params.id, "dismissed", req.body, actorOf(req)) })));
  router.post("/checks/:id/reopen", wrap(async (req, res) => res.json({ success: true, data: await reopenFlag(userIdOf(req), req.params.id) })));
  router.get("/lookups", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const [properties, owners, suppliers] = await Promise.all([
      utcQuery(pool, `SELECT id, name FROM properties WHERE user_id = $1 ORDER BY name`, [userId]),
      utcQuery(pool, `SELECT id, name FROM property_owners WHERE user_id = $1 ORDER BY name`, [userId]),
      utcQuery(pool, `SELECT id, name, archived_at IS NOT NULL AS archived FROM suppliers WHERE user_id = $1 ORDER BY name`, [userId]),
    ]);
    res.json({ success: true, data: { properties: properties.rows, owners: owners.rows, suppliers: suppliers.rows } });
  }));

  return router;
}
