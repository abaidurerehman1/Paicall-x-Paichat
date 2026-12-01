/**
 * AGT-01 API (/api/ai-employees). The old endpoints (/api/agents, /api/chat-platform/chatbots) keep working; what they
 * change comes back to the employee.
 *   GET    /           the employees as cards: channels, status, last activity
 *   GET    /:id        one employee
 *   POST   /           create { name, role, department, objectives, instructions, tone, languages, knowledgeIds, tools,
 *                      channels: { phone: { enabled, provider, voice, firstMessage, transferNumber }, web_chat: { enabled,
 *                      welcomeMessage }, whatsapp|sms|email|messenger: { enabled } }, status }
 *   PATCH  /:id        update (any of the above); written to every channel
 *   DELETE /:id        delete the employee with its phone agent and chatbot
 *   GET    /:id/versions                     saved versions (instructions + playbook, AGT-02)
 *   POST   /:id/versions/:version/rollback   put a version back on every channel
 *   GET    /connections                      which messaging channels are connected { whatsapp, sms, email, messenger }
 *   POST   /playbook/generate { url | knowledgeId | text, goal? }   a draft playbook (not saved)
 * Writes are for the account owner (chatbots are owner-only, CHT).
 */
import { Router, type Request, type Response } from "express";
import {
  createEmployee, deleteEmployee, EmployeeError, generatePlaybook, getEmployee, listEmployees, listVersions, messagingConnections, rollbackEmployee, updateEmployee,
} from "./service";

type Req = Request & { userId?: string; isTeamMember?: boolean };
const userIdOf = (req: Request) => (req as Req).userId!;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof EmployeeError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[AI employees]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

const ownerOnly = (req: Request) => {
  if ((req as Req).isTeamMember) throw new EmployeeError(403, "AI employees are managed by the account owner");
};

export function createAiEmployeeRoutes(): Router {
  const router = Router();
  router.get("/", wrap(async (req, res) => res.json({ success: true, data: await listEmployees(userIdOf(req)) })));
  router.post("/playbook/generate", wrap(async (req, res) => { ownerOnly(req); res.json({ success: true, data: await generatePlaybook(userIdOf(req), req.body ?? {}) }); }));
  router.get("/connections", wrap(async (req, res) => res.json({ success: true, data: await messagingConnections(userIdOf(req)) })));
  router.get("/:id/versions", wrap(async (req, res) => res.json({ success: true, data: await listVersions(userIdOf(req), req.params.id) })));
  router.post("/:id/versions/:version/rollback", wrap(async (req, res) => {
    ownerOnly(req);
    res.json({ success: true, data: await rollbackEmployee(userIdOf(req), req.params.id, Number(req.params.version), userIdOf(req)) });
  }));
  router.get("/:id", wrap(async (req, res) => res.json({ success: true, data: await getEmployee(userIdOf(req), req.params.id) })));
  router.post("/", wrap(async (req, res) => {
    ownerOnly(req);
    res.status(201).json({ success: true, data: await createEmployee(userIdOf(req), req.body, { by: userIdOf(req) }) });
  }));
  router.patch("/:id", wrap(async (req, res) => {
    ownerOnly(req);
    res.json({ success: true, data: await updateEmployee(userIdOf(req), req.params.id, req.body, { by: userIdOf(req) }) });
  }));
  router.delete("/:id", wrap(async (req, res) => {
    ownerOnly(req);
    res.json({ success: true, data: await deleteEmployee(userIdOf(req), req.params.id) });
  }));
  return router;
}
