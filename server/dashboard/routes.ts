/**
 * DSH-03 / DSH-05 API (signed in).
 *
 *   /api/attention                  GET   everything waiting for a person, for this viewer (team role aware)
 *   /api/command-center/layout      GET   this person's dashboard layout (saved, else the industry default) and the widgets they can add
 *                                   PUT   { widgets: [...] } · DELETE — back to the default
 *   /api/command-center/widgets     GET   ?ids=pipeline,tasks,… → each widget's data (or its error), loaded in parallel
 *   /api/briefing                   GET   ?date=YYYY-MM-DD → the briefing (text included)
 *   /api/briefing/performance       GET   ?from&to&campaignId → calling results per campaign
 *   /api/briefing/schedule          GET PUT { enabled, time, days[], channels: { email, whatsapp } };  POST /send — send it now
 *                                   → { reached[], errors[], channels: { email?, whatsapp?: { sent, to, message } } } (400 when none sent)
 *   /api/notification-settings      GET PUT channels per type, quiet hours, digest time, alert email / phone
 *                    /deliveries    GET   recent email / WhatsApp / SMS / push sends and why some were not sent
 *                    /test          POST  { channel } — a test alert on that channel, now
 *                    /push          GET key · POST subscription · DELETE { endpoint }  (this browser)
 */
import { Router, type Request, type Response } from "express";
import { attentionList } from "./attention";
import { getLayout, resetLayout, saveLayout, widgetData } from "./widgets";
import { LayoutInputError } from "@shared/dashboard-widgets";
import { briefing, campaignPerformance, DATE } from "./briefing";
import { briefingReadiness, getBriefingSchedule, saveBriefingSchedule, sendBriefing } from "./jobs";
import { briefingText, localDay } from "@shared/briefing";
import { NOTIFICATION_TYPES, EXTERNAL_CHANNELS, defaultPreference } from "@shared/notifications";
import { getWorkspaceSettings } from "../services/workspace";
import { utcQuery } from "../utils/utc-query";
import { pool } from "../db";
import { vapidPublicKey } from "../staff/push";
import {
  getNotificationSettings, saveNotificationSettings, recentDeliveries, savePushSubscription, removePushSubscription, pushSubscriptionCount,
} from "../notifications/delivery";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId: string; permissions?: unknown } };

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof HttpError) return res.status(e.status).json({ success: false, error: e.message });
    if (e?.status === 400 || /must be|Choose|not a valid|international format/.test(String(e?.message))) {
      return res.status(400).json({ success: false, error: e.message });
    }
    console.error("[Dashboard]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new HttpError(401, "Authentication required");
  return req.userId;
}
const memberOf = (req: AuthedRequest) => (req.isTeamMember && req.teamMember?.memberId ? req.teamMember : null);

/** DSH-01: the command dashboard. */
export function createCommandCenterRoutes(): Router {
  const router = Router();
  const viewerOf = (req: AuthedRequest) => {
    const member = memberOf(req);
    return { userId: userIdOf(req), memberId: member?.memberId ?? null, permissions: member ? member.permissions ?? {} : null };
  };
  const layoutError = (e: unknown) => (e instanceof LayoutInputError ? new HttpError(400, e.message) : e);
  router.get("/layout", wrap(async (req, res) => res.json({ success: true, data: await getLayout(viewerOf(req)) })));
  router.put("/layout", wrap(async (req, res) => {
    try {
      res.json({ success: true, data: await saveLayout(viewerOf(req), req.body) });
    } catch (e) { throw layoutError(e); }
  }));
  router.delete("/layout", wrap(async (req, res) => res.json({ success: true, data: await resetLayout(viewerOf(req)) })));
  router.get("/widgets", wrap(async (req, res) => {
    const ids = String(req.query.ids ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 30);
    res.json({ success: true, data: await widgetData(viewerOf(req), ids) });
  }));
  return router;
}

export function createAttentionRoutes(): Router {
  const router = Router();
  router.get("/", wrap(async (req, res) => {
    const member = memberOf(req);
    res.json({ success: true, data: await attentionList(userIdOf(req), { permissions: member ? member.permissions ?? {} : null }) });
  }));
  return router;
}

export function createBriefingRoutes(): Router {
  const router = Router();

  router.get("/", wrap(async (req, res) => {
    const date = typeof req.query.date === "string" && DATE.test(req.query.date) ? req.query.date : undefined;
    const b = await briefing(userIdOf(req), date);
    res.json({ success: true, data: { ...b, text: briefingText(b) } });
  }));

  router.get("/performance", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const tz = (await getWorkspaceSettings(userId)).timezone || "UTC";
    const yesterday = localDay(new Date(), tz, -1).date;
    const from = typeof req.query.from === "string" ? req.query.from : yesterday;
    const to = typeof req.query.to === "string" ? req.query.to : from;
    if (!DATE.test(from) || !DATE.test(to) || from > to) throw new HttpError(400, "from and to must be dates (YYYY-MM-DD), from on or before to");
    const campaignId = typeof req.query.campaignId === "string" && req.query.campaignId ? req.query.campaignId : undefined;
    res.json({ success: true, data: await campaignPerformance(userId, { from, to, campaignId }, tz) });
  }));

  router.get("/schedule", wrap(async (req, res) => res.json({ success: true, data: await getBriefingSchedule(userIdOf(req)) })));
  router.put("/schedule", wrap(async (req, res) => res.json({ success: true, data: await saveBriefingSchedule(userIdOf(req), req.body) })));
  router.get("/schedule/readiness", wrap(async (req, res) => res.json({ success: true, data: await briefingReadiness(userIdOf(req)) })));
  // Body { only: ["email"] }: this send uses only those of the chosen channels ("continue with email only"); the
  // saved schedule is not changed.
  router.post("/schedule/send", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const saved = await getBriefingSchedule(userId);
    const only = Array.isArray(req.body?.only) ? (req.body.only as unknown[]).map(String) : null;
    const s = only ? { ...saved, channels: { email: saved.channels.email && only.includes("email"), whatsapp: saved.channels.whatsapp && only.includes("whatsapp") } } : saved;
    if (!s.channels.email && !s.channels.whatsapp) throw new HttpError(400, "Turn on email or WhatsApp for the briefing, then save");
    const out = await sendBriefing(userId, s);
    // Nothing reached: still a 400 with the per-channel reasons, so the screen can say what happened on each.
    if (!out.reached.length) return res.status(400).json({ success: false, error: out.errors.join("\n"), data: out });
    res.json({ success: true, data: out });
  }));
  return router;
}

export function createNotificationSettingsRoutes(): Router {
  const router = Router();

  router.get("/", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const [settings, ws, owner, pushDevices] = await Promise.all([
      getNotificationSettings(userId), getWorkspaceSettings(userId),
      utcQuery(pool, `SELECT u.email, w.approval_whatsapp FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]).then((r) => r.rows[0]),
      pushSubscriptionCount(userId),
    ]);
    res.json({ success: true, data: {
      settings,
      types: NOTIFICATION_TYPES.map((t) => ({ ...t, preference: settings.types[t.key] ?? defaultPreference(t.key) })),
      timezone: ws.timezone || "UTC",
      fallback: { email: owner?.email ?? null, phone: owner?.approval_whatsapp ?? null },
      pushDevices,
    } });
  }));

  router.put("/", wrap(async (req, res) => res.json({ success: true, data: await saveNotificationSettings(userIdOf(req), req.body) })));

  router.get("/deliveries", wrap(async (req, res) => res.json({ success: true, data: await recentDeliveries(userIdOf(req), Number(req.query.limit) || 30) })));

  router.post("/test", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const channel = String(req.body?.channel ?? "");
    if (!(EXTERNAL_CHANNELS as readonly string[]).includes(channel)) throw new HttpError(400, `channel must be one of ${EXTERNAL_CHANNELS.join(", ")}`);
    const { rows } = await utcQuery(pool,
      `INSERT INTO notification_deliveries (user_id, type, title, message, link, channel, critical, send_after)
       VALUES ($1, 'other', 'Test alert', 'This is a test. Alerts you choose in Settings → Notifications arrive like this.', '/app/attention', $2, true, (now() AT TIME ZONE 'UTC'))
       RETURNING id`, [userId, channel]);
    res.status(202).json({ success: true, data: { id: rows[0].id, message: "Queued: it is sent within a minute. Its result shows under Recent sends." } });
  }));

  router.get("/push/key", wrap(async (_req, res) => res.json({ success: true, data: { publicKey: await vapidPublicKey() } })));
  router.post("/push", wrap(async (req, res) => {
    await savePushSubscription(userIdOf(req), memberOf(req)?.memberId ?? null, req.body);
    res.status(201).json({ success: true });
  }));
  router.delete("/push", wrap(async (req, res) => {
    await removePushSubscription(userIdOf(req), String(req.body?.endpoint ?? ""));
    res.json({ success: true });
  }));
  return router;
}
