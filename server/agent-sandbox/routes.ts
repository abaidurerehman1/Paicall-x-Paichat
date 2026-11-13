/**
 * AGT-06 API, /api/agent-sandbox:
 *   GET    /scenarios                    built-in and the account's scenarios
 *   POST   /scenarios                    { name, persona, opening?, expectations[], expectedTools? }
 *   DELETE /scenarios/:id
 *   GET    /:agentId                     the agent as calls run it (prompt, first words, tools), scenarios + latest result
 *   POST   /:agentId/chat                { history: [{ role: user | assistant, text }] } → { reply, tools, ended }
 *   POST   /:agentId/run                 { keys?: [] } runs scenarios in the background (all when none given)
 *   GET    /:agentId/runs                latest runs (conversation, checks, verdict)
 *   GET    /:agentId/versions            per agent version: scenarios passed / run
 *   PUT    /:agentId/settings            { autoRun?, scenarioSet? } run every scenario after each change; which built-in
 *                                        set tests the agent ("sales" | "clinic", null = automatic)
 */
import { Router, type Request, type Response } from "express";
import { addScenario, chat, deleteScenario, runs, sandbox, SandboxError, scenariosFor, startRuns, updateSettings, versionResults } from "./service";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;

const wrap = (fn: (req: Request) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req).then((data) => res.json({ success: true, data })).catch((e: any) => {
    if (e instanceof SandboxError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Agent sandbox]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createAgentSandboxRoutes(): Router {
  const r = Router();
  r.get("/scenarios", wrap((req) => scenariosFor(userIdOf(req))));
  r.post("/scenarios", wrap((req) => addScenario(userIdOf(req), req.body ?? {})));
  r.delete("/scenarios/:id", wrap((req) => deleteScenario(userIdOf(req), req.params.id)));
  r.get("/:agentId", wrap((req) => sandbox(userIdOf(req), req.params.agentId)));
  r.post("/:agentId/chat", wrap((req) => chat(userIdOf(req), req.params.agentId, req.body ?? {})));
  r.post("/:agentId/run", wrap((req) => startRuns(userIdOf(req), req.params.agentId, Array.isArray(req.body?.keys) ? req.body.keys.map(String) : null, "manual")));
  r.get("/:agentId/runs", wrap((req) => runs(userIdOf(req), req.params.agentId)));
  r.get("/:agentId/versions", wrap((req) => versionResults(userIdOf(req), req.params.agentId)));
  r.put("/:agentId/settings", wrap((req) => updateSettings(userIdOf(req), req.params.agentId, req.body ?? {})));
  return r;
}
