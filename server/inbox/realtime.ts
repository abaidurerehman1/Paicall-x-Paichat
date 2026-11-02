/**
 * CHT-05: realtime inbox over WebSocket (ws://<host>/ws/inbox?token=<access token>).
 *
 * Postgres announces every conversation change with NOTIFY "inbox_events" (migration 0013,
 * written by triggers, so it covers every channel and every app instance). This module keeps one
 * LISTEN connection per process and forwards each event to the open inboxes of that account:
 *   server → browser  {type:"event", kind:"message"|"message_update"|"conversation"|"handover", conversationId, messageId?, reason?}
 *                     {type:"typing", conversationId, name}            (another staff member typing)
 *   browser → server  {type:"typing", conversationId}
 * Events only say what changed; the browser re-reads it through the normal API, which applies
 * permissions. Sockets need the same token as the API (owner or team member with Conversations).
 */
import type { IncomingMessage, Server } from "http";
import type { Duplex } from "stream";
import jwt from "jsonwebtoken";
import pg from "pg";
import { WebSocket, WebSocketServer } from "ws";
import { isTeamManagementInstalled, validateUserTeamSession } from "../plugins/team-management-adapter";
import { JWT_SECRET } from "../utils/jwt-secret";
import { resolveActor } from "./service";

const PATH = "/ws/inbox";
const CHANNEL = "inbox_events";

type Client = { ws: WebSocket; userId: string; name: string; alive: boolean };
const clients = new Map<string, Set<Client>>(); // owner user id → open inboxes
let listener: pg.Client | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;

/** Same rules as the API (authenticateHybrid): a user JWT, or a team member session with Conversations access. */
async function authenticate(token: string): Promise<{ userId: string; memberId: string | null } | null> {
  if (!token) return null;
  try {
    const d = jwt.verify(token, JWT_SECRET) as { userId?: string; teamMemberId?: string };
    if (d?.userId) return { userId: d.userId, memberId: d.teamMemberId ?? null };
  } catch {
    // not a user JWT: maybe a team member session
  }
  try {
    if (!isTeamManagementInstalled()) return null;
    const tm = await validateUserTeamSession(token);
    if (!tm) return null;
    const allowed = (tm.permissions as any)?.messaging?.conversations?.canRead === true;
    return allowed ? { userId: String(tm.userId), memberId: String(tm.memberId) } : null;
  } catch {
    return null;
  }
}

function send(c: Client, payload: unknown) {
  if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(payload));
}

function broadcast(userId: string, payload: unknown, except?: Client) {
  for (const c of clients.get(userId) ?? []) if (c !== except) send(c, payload);
}

async function listen() {
  if (listener || !process.env.DATABASE_URL) return;
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  client.on("notification", (n) => {
    if (n.channel !== CHANNEL || !n.payload) return;
    try {
      const e = JSON.parse(n.payload) as { u: string; c: string; m?: string; k: string; r?: string };
      if (clients.has(e.u)) broadcast(e.u, { type: "event", kind: e.k, conversationId: e.c, messageId: e.m ?? null, ...(e.r ? { reason: e.r } : {}) });
    } catch {
      // ignore malformed payloads
    }
  });
  const retry = (why: string) => {
    console.warn(`[Inbox] realtime listener lost (${why}); reconnecting`);
    listener = null;
    client.removeAllListeners();
    client.end().catch(() => {});
    if (!reconnectTimer) reconnectTimer = setTimeout(() => { reconnectTimer = null; listen().catch(() => {}); }, 3000);
    // Tell open inboxes to refresh: events may have been missed while disconnected.
    for (const set of clients.values()) for (const c of set) send(c, { type: "resync" });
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

/** How many inboxes of this account are open on this server (CHT-04: who can pick up a handover now). */
export function onlineStaff(userId: string): number {
  return clients.get(userId)?.size ?? 0;
}

export function setupInboxRealtime(httpServer: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  listen().catch(() => {});

  httpServer.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== PATH) return; // other handlers own other paths
    const token = url.searchParams.get("token") ?? "";
    authenticate(token).then(async (who) => {
      if (!who) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
      const actor = await resolveActor(who.userId, who.memberId);
      wss.handleUpgrade(request, socket, head, (ws) => {
        const c: Client = { ws, userId: who.userId, name: actor.name, alive: true };
        if (!clients.has(c.userId)) clients.set(c.userId, new Set());
        clients.get(c.userId)!.add(c);
        ws.on("pong", () => { c.alive = true; });
        ws.on("message", (raw) => {
          try {
            const msg = JSON.parse(String(raw));
            if (msg?.type === "typing" && typeof msg.conversationId === "string" && msg.conversationId.length <= 64) {
              broadcast(c.userId, { type: "typing", conversationId: msg.conversationId, name: c.name }, c);
            }
          } catch {
            // ignore
          }
        });
        ws.on("close", () => {
          const set = clients.get(c.userId);
          set?.delete(c);
          if (set && !set.size) clients.delete(c.userId);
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
