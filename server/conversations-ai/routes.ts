/**
 * Several AI employees on a messaging channel, /api/ai-routing (Settings → Messaging):
 *   GET /    each channel's main employees and the ones ticked besides them, and the employees to tick
 *   PUT /    { channel: whatsapp | sms | email | messenger, chatbotIds: [...] }  the employees ticked on a channel
 */
import { Router, type Request, type Response } from "express";
import { getRouting, RoutingError, setTeam } from "./routing";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;

const wrap = (fn: (req: Request) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req).then((data) => res.json({ success: true, data })).catch((e: any) => {
    if (e instanceof RoutingError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[AI routing]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createAiRoutingRoutes(): Router {
  const r = Router();
  r.get("/", wrap((req) => getRouting(userIdOf(req))));
  r.put("/", wrap((req) => setTeam(userIdOf(req), req.body ?? {})));
  return r;
}
