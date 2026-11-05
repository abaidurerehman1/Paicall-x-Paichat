/**
 * PLT-07: approvals API.
 *
 *   /api/approvals (owner or team member; team permission "Approvals", rules/settings under "Settings")
 *     GET    /?status=pending|history|all|<status>&limit=&before=
 *     GET    /count                       pending count (badge)
 *     GET    /catalog                     every AI action with risk level and default mode
 *     GET    /policies    PUT /policies   DELETE /policies/:id
 *     GET    /settings    PUT /settings   { approvalWhatsapp }
 *     GET    /audit?limit=&before=&action=&entityId=
 *     POST   /requests                    ask for approval from a workflow / integration
 *     GET    /:id
 *     POST   /:id/decide                  { decision: approve | reject, optionId?, note? }
 *
 *   /api/approvals/act/:token (public, one-tap link from the approval email / WhatsApp)
 *     GET  → page with the request and Approve / Reject;  POST → decides
 */
import { exportAgent, getMatrix, listAllAgents, readExport, saveMatrix } from "../agent-permissions/service";
import express, { Router, type Request, type Response } from "express";
import {
  ApprovalError, catalog, countPending, decide, decideByToken, deletePolicy, findByToken, getRequest, getSettings, guard,
  listAudit, listPolicies, listRequests, requestRow, savePolicy, saveSettings,
} from "./service";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId: string } };

const q = (v: unknown) => (typeof v === "string" && v !== "" ? v : undefined);

function userIdOf(req: AuthedRequest): string {
  if (!req.userId) throw new ApprovalError(401, "Authentication required");
  return req.userId;
}

function actorOf(req: AuthedRequest) {
  return req.isTeamMember && req.teamMember?.memberId
    ? { type: "team_member" as const, id: req.teamMember.memberId }
    : { type: "user" as const, id: userIdOf(req) };
}

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: unknown) => {
    if (e instanceof ApprovalError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Approvals]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createApprovalRoutes(): Router {
  const router = Router();

  router.get("/", wrap(async (req, res) => {
    res.json({ success: true, ...(await listRequests(userIdOf(req), { status: q(req.query.status), limit: Number(req.query.limit) || undefined, before: q(req.query.before) })) });
  }));
  router.get("/count", wrap(async (req, res) => res.json({ success: true, data: { pending: await countPending(userIdOf(req)) } })));
  router.get("/catalog", wrap(async (_req, res) => res.json({ success: true, data: catalog() })));
  // AGT-03: per-agent permissions matrix, and agent export files.
  router.get("/agents", wrap(async (req, res) => res.json({ success: true, data: await listAllAgents(userIdOf(req)) })));
  router.get("/agents/:agentId/matrix", wrap(async (req, res) => res.json({ success: true, data: await getMatrix(userIdOf(req), req.params.agentId) })));
  router.put("/agents/:agentId/matrix", wrap(async (req, res) => {
    res.json({ success: true, data: await saveMatrix(userIdOf(req), req.params.agentId, req.body?.rows, userIdOf(req), { note: typeof req.body?.note === "string" ? req.body.note.slice(0, 300) : undefined }) });
  }));
  router.get("/agents/:agentId/export", wrap(async (req, res) => {
    const bundle = await exportAgent(userIdOf(req), req.params.agentId);
    res.setHeader("Content-Disposition", `attachment; filename="agent-${String(bundle.agent.name ?? "export").replace(/[^\w-]+/g, "_").slice(0, 60)}.json"`);
    res.json(bundle);
  }));
  router.post("/agents/import/check", wrap(async (req, res) => res.json({ success: true, data: readExport(req.body) })));
  router.get("/policies", wrap(async (req, res) => res.json({ success: true, data: await listPolicies(userIdOf(req)) })));
  router.put("/policies", wrap(async (req, res) => res.json({ success: true, data: await savePolicy(userIdOf(req), req.body) })));
  router.delete("/policies/:id", wrap(async (req, res) => {
    await deletePolicy(userIdOf(req), req.params.id);
    res.json({ success: true });
  }));
  router.get("/settings", wrap(async (req, res) => res.json({ success: true, data: await getSettings(userIdOf(req)) })));
  router.put("/settings", wrap(async (req, res) => res.json({ success: true, data: await saveSettings(userIdOf(req), req.body) })));
  router.get("/audit", wrap(async (req, res) => {
    res.json({ success: true, ...(await listAudit(userIdOf(req), { limit: Number(req.query.limit) || undefined, before: q(req.query.before), action: q(req.query.action), entityId: q(req.query.entityId) })) });
  }));

  router.post("/requests", wrap(async (req, res) => {
    const b = req.body ?? {};
    const kind = b.kind === "expense" ? "expense.approve" : b.kind === "decision" ? "decision.request" : null;
    if (!kind) throw new ApprovalError(400, "kind must be expense or decision");
    if (typeof b.title !== "string" || b.title.trim().length < 3) throw new ApprovalError(400, "title is required");
    if (kind === "expense.approve" && (b.amount == null || typeof b.amount !== "number")) throw new ApprovalError(400, "amount is required for expenses");
    const options = Array.isArray(b.options) ? b.options : [];
    if (options.length > 5 || options.some((o: any) => !o || !/^[A-Za-z0-9_-]{1,40}$/.test(String(o.id)) || typeof o.label !== "string" || !o.label.trim())) {
      throw new ApprovalError(400, "options must be up to 5 items of { id, label }");
    }
    const actor = actorOf(req);
    const r = await guard({
      userId: userIdOf(req), actionKey: kind, actor: { ...actor, label: actor.type === "team_member" ? "Team member" : "Owner" },
      agentId: q(b.agentId) ?? null, title: b.title.trim(), reason: typeof b.reason === "string" ? b.reason : null,
      amount: b.amount ?? null, currency: typeof b.currency === "string" ? b.currency.toUpperCase().slice(0, 3) : null,
      options: options.map((o: any) => ({ id: String(o.id), label: String(o.label).slice(0, 60) })),
      entity: b.entity?.type && b.entity?.id ? { type: String(b.entity.type).slice(0, 50), id: String(b.entity.id).slice(0, 100) } : null,
    });
    res.status(r.decision === "pending" ? 202 : 200).json({ success: true, data: r });
  }));

  router.get("/:id", wrap(async (req, res) => res.json({ success: true, data: await getRequest(userIdOf(req), req.params.id) })));
  router.post("/:id/decide", wrap(async (req, res) => {
    const b = req.body ?? {};
    const data = await decide({
      userId: userIdOf(req), requestId: req.params.id, decision: b.decision, optionId: q(b.optionId) ?? null,
      note: typeof b.note === "string" ? b.note : null, actor: actorOf(req), via: "dashboard",
    });
    res.json({ success: true, data });
  }));

  return router;
}

// ── Public one-tap page ──────────────────────────────────────────────────────────────

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>
  :root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--fg:#111827;--muted:#6b7280;--line:#e5e7eb;--ok:#4f46e5;--no:#b91c1c}
  @media (prefers-color-scheme:dark){:root{--bg:#0b0f17;--card:#141a24;--fg:#e5e7eb;--muted:#9ca3af;--line:#273041}}
  body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
  main{max-width:520px;margin:32px auto;padding:0 16px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px}
  h1{font-size:20px;margin:0 0 12px} p{margin:0 0 10px} .muted{color:var(--muted);font-size:14px}
  label{display:flex;gap:8px;align-items:center;padding:10px;border:1px solid var(--line);border-radius:8px;margin-bottom:8px}
  .row{display:flex;gap:10px;margin-top:16px} button{flex:1;padding:14px;border:0;border-radius:8px;font-size:16px;font-weight:600;color:#fff;cursor:pointer}
  .approve{background:var(--ok)} .reject{background:var(--no)}
</style></head><body><main><div class="card">${body}</div></main></body></html>`;
}

function details(r: ReturnType<typeof requestRow>) {
  return `<h1>${esc(r.title)}</h1>
    ${r.reason ? `<p>${esc(r.reason)}</p>` : ""}
    ${r.amount != null ? `<p><strong>${esc(r.amount.toLocaleString("en-US", { maximumFractionDigits: 2 }))} ${esc(r.currency ?? "")}</strong></p>` : ""}
    <p class="muted">${esc(r.actionLabel)} · requested ${esc(new Date(r.createdAt).toUTCString())}</p>`;
}

export function createPublicApprovalRoutes(): Router {
  const router = Router();
  router.use(express.urlencoded({ extended: false, limit: "10kb" }));
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Robots-Tag", "noindex");
    next();
  });

  router.get("/:token", async (req, res) => {
    try {
      const row = await findByToken(req.params.token);
      if (!row) return res.status(404).send(page("Link not valid", "<h1>This link is not valid</h1><p class=\"muted\">It may have been replaced by a newer request.</p>"));
      const r = requestRow(row);
      if (r.status !== "pending") {
        return res.send(page("Already decided", `${details(r)}<p>This request is already <strong>${esc(r.status)}</strong>.</p>`));
      }
      const opts = r.options as Array<{ id: string; label: string }>;
      const choices = opts.length
        ? opts.map((o, i) => `<label><input type="radio" name="optionId" value="${esc(o.id)}" ${i === 0 ? "checked" : ""}> ${esc(o.label)}</label>`).join("")
        : "";
      res.send(page("Approval needed", `${details(r)}
        <form method="post">${choices}
          <div class="row"><button class="approve" name="decision" value="approve">Approve</button>
          <button class="reject" name="decision" value="reject">Reject</button></div>
        </form>`));
    } catch (e) {
      console.error("[Approvals] act page", e);
      res.status(500).send(page("Error", "<h1>Something went wrong</h1>"));
    }
  });

  router.post("/:token", async (req, res) => {
    try {
      const decision = req.body?.decision === "reject" ? "reject" : req.body?.decision === "approve" ? "approve" : null;
      if (!decision) return res.status(400).send(page("Choose", "<h1>Choose Approve or Reject</h1>"));
      const r = await decideByToken(req.params.token, decision, q(req.body?.optionId) ?? null, "email");
      res.send(page("Done", `${details(r)}<p><strong>${decision === "approve" ? "Approved" : "Rejected"}.</strong> ${decision === "approve" ? "It will run in a moment." : "Nothing will run."}</p>`));
    } catch (e) {
      const msg = e instanceof ApprovalError ? e.message : "Something went wrong";
      res.status(e instanceof ApprovalError ? e.status : 500).send(page("Not done", `<h1>${esc(msg)}</h1>`));
    }
  });
  return router;
}
