/**
 * Live notifications over WebSocket (ws://<host>/ws/notifications?token=<access token>), so the bell and banner
 * refresh when something changes instead of polling.
 *
 * Postgres announces every notification change with NOTIFY "notification_events" (migration 0073, a trigger, so it
 * covers every place that writes notifications and every app instance). One LISTEN connection per process forwards
 * each event to the open pages of that account, or to everyone for a broadcast notification:
 *   server → browser  {type:"changed"}   notifications changed: re-read them through the normal API
 *                     {type:"resync"}    the listener reconnected: events may have been missed, re-read
 * Sockets accept the same logins as the API: an owner's JWT or a team member's session (the bell shows the
 * account's notifications to its team).
 */
import type { IncomingMessage, Server } from "http";
import type { Duplex } from "stream";
import jwt from "jsonwebtoken";
import pg from "pg";
import { WebSocket, WebSocketServer } from "ws";
import { isTeamManagementInstalled, validateUserTeamSession } from "../plugins/team-management-adapter";
import { JWT_SECRET } from "../utils/jwt-secret";

const PATH = "/ws/notifications";
const CHANNEL = "notification_events";

type Client = { ws: WebSocket; userId: string; alive: boolean };
const clients = new Map<string, Set<Client>>(); // account (owner) id → open pages
let listener: pg.Client | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;

/** The account a token belongs to: an owner's JWT, or a team member's session (its owner's account). */
async function accountOf(token: string): Promise<string | null> {
  if (!token) return null;
  try {
    const d = jwt.verify(token, JWT_SECRET) as { userId?: string };
    if (d?.userId) return d.userId;
  } catch {
    // not a user JWT: maybe a team member session
  }
  try {
    if (!isTeamManagementInstalled()) return null;
    const member = await validateUserTeamSession(token);
    return member ? String(member.userId) : null;
  } catch {
    return null;
  }
}

function send(c: Client, payload: unknown) {
  if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(payload));
}

/** To one account's pages, or to every open page for a broadcast (userId null). */
function notifyPages(userId: string | null, payload: unknown) {
  const targets = userId ? [clients.get(userId) ?? new Set<Client>()] : [...clients.values()];
  for (const set of targets) for (const c of set) send(c, payload);
}

async function listen() {
  if (listener || !process.env.DATABASE_URL) return;
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  client.on("notification", (n) => {
    if (n.channel !== CHANNEL || !n.payload) return;
    try {
      const e = JSON.parse(n.payload) as { u: string | null };
      notifyPages(e.u ?? null, { type: "changed" });
    } catch {
      // ignore malformed payloads
    }
  });
  const retry = (why: string) => {
    console.warn(`[Notifications] realtime listener lost (${why}); reconnecting`);
    listener = null;
    client.removeAllListeners();
    client.end().catch(() => {});
    if (!reconnectTimer) reconnectTimer = setTimeout(() => { reconnectTimer = null; listen().catch(() => {}); }, 3000);
    notifyPages(null, { type: "resync" });
  };
  client.on("error", (e) => retry(e.message));
  client.on("end", () => listener === client && retry("connection closed"));
  try {
    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
    listener = client;
  } catch (e: any) {
    retry(e?.message ?? String(e));
  }
}

export function setupNotificationsRealtime(httpServer: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  listen().catch(() => {});

  httpServer.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== PATH) return; // other handlers own other paths
    accountOf(url.searchParams.get("token") ?? "").then((userId) => {
      if (!userId) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        const c: Client = { ws, userId, alive: true };
        if (!clients.has(userId)) clients.set(userId, new Set());
        clients.get(userId)!.add(c);
        ws.on("pong", () => { c.alive = true; });
        ws.on("close", () => {
          const set = clients.get(userId);
          set?.delete(c);
          if (set && !set.size) clients.delete(userId);
        });
        send(c, { type: "ready" });
      });
    }).catch(() => socket.destroy());
  });

  // Drop dead connections (laptops closed, networks gone).
  const heartbeat = setInterval(() => {
    for (const set of clients.values()) {
      for (const c of set) {
        if (!c.alive) { c.ws.terminate(); continue; }
        c.alive = false;
        try { c.ws.ping(); } catch { /* closed */ }
      }
    }
  }, 30_000);
  heartbeat.unref();
}
