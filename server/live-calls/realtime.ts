/**
 * CAL-10: listen to a live call and take it over from the browser — ws://<host>/ws/live-calls?token=<access token>.
 *
 *   browser → server  {type:"listen", table, id}   start listening to a call of this account
 *                     {type:"leave"}               stop listening (and hand the call back, if taken over)
 *                     {type:"takeover"} / {type:"release"}
 *                     {type:"mic", b64}            the supervisor's microphone, μ-law 8 kHz, while taken over
 *   server → browser  {type:"audio", who:"caller"|"agent", b64}   μ-law 8 kHz
 *                     {type:"clear"}               the AI was interrupted (drop its queued audio)
 *                     {type:"transcript", role, text} · {type:"takeover", by} · {type:"ended"} · {type:"error", error}
 *
 * Owners, and team members whose role can see campaigns or calls.
 */
import type { IncomingMessage, Server } from "http";
import type { Duplex } from "stream";
import { randomUUID } from "crypto";
import jwt from "jsonwebtoken";
import { WebSocket, WebSocketServer } from "ws";
import { isTeamManagementInstalled, validateUserTeamSession } from "../plugins/team-management-adapter";
import { JWT_SECRET } from "../utils/jwt-secret";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { liveHub, type LiveEvent, type LiveListener } from "./hub";
import { liveKeyFor } from "./service";

const PATH = "/ws/live-calls";
/** Audio is dropped for a browser that can't keep up, rather than queued without limit. */
const MAX_BUFFERED = 512 * 1024;

async function authenticate(token: string): Promise<{ userId: string; name: string } | null> {
  if (!token) return null;
  try {
    const d = jwt.verify(token, JWT_SECRET) as { userId?: string; teamMemberId?: string };
    if (d?.userId) {
      const { rows } = await utcQuery(pool, `SELECT coalesce(name, email) AS name FROM users WHERE id = $1`, [d.userId]);
      return { userId: d.userId, name: rows[0]?.name ?? "Supervisor" };
    }
  } catch {
    // not a user JWT: maybe a team member session
  }
  try {
    if (!isTeamManagementInstalled()) return null;
    const tm: any = await validateUserTeamSession(token);
    if (!tm) return null;
    const p = tm.permissions ?? {};
    const canSee = (section: unknown) => !!section && Object.values(section as Record<string, any>).some((x) => x?.canRead === true);
    if (!canSee(p.campaigns) && !canSee(p.calls)) return null;
    return { userId: String(tm.userId), name: [tm.firstName, tm.lastName].filter(Boolean).join(" ") || tm.email || "Team member" };
  } catch {
    return null;
  }
}

export function setupLiveCallRealtime(httpServer: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  httpServer.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== PATH) return; // other handlers own other paths
    authenticate(url.searchParams.get("token") ?? "").then((who) => {
      if (!who) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        let key: string | null = null;
        let alive = true;
        const me: LiveListener = {
          id: randomUUID(),
          name: who.name,
          send(e: LiveEvent) {
            if (ws.readyState !== WebSocket.OPEN) return;
            if (e.type === "audio" && ws.bufferedAmount > MAX_BUFFERED) return;
            ws.send(JSON.stringify(e));
            if (e.type === "ended") key = null;
          },
        };
        const error = (text: string) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: "error", error: text }));
        const leave = () => { if (key) liveHub.leave(key, me); key = null; };

        ws.on("pong", () => { alive = true; });
        ws.on("message", async (raw) => {
          let msg: any;
          try { msg = JSON.parse(String(raw)); } catch { return; }
          try {
            if (msg?.type === "listen") {
              leave();
              const k = await liveKeyFor(who.userId, String(msg.table ?? ""), String(msg.id ?? ""));
              if (!k || !liveHub.listen(k, me)) return error("This call can't be listened to (it has ended, or runs on ElevenLabs)");
              key = k;
            } else if (msg?.type === "leave") {
              leave();
            } else if (msg?.type === "takeover" && key) {
              const r = liveHub.takeover(key, me);
              if (!r.ok) error(r.error);
            } else if (msg?.type === "release" && key) {
              liveHub.release(key, me);
            } else if (msg?.type === "mic" && key && typeof msg.b64 === "string" && msg.b64.length <= 16_000) {
              liveHub.supervisorAudio(key, me, msg.b64);
            }
          } catch (e: any) {
            error(e?.message ?? "Something went wrong");
          }
        });
        ws.on("close", leave);
        const beat = setInterval(() => {
          if (!alive) { ws.terminate(); return; }
          alive = false;
          try { ws.ping(); } catch { /* closed */ }
        }, 30_000);
        beat.unref();
        ws.on("close", () => clearInterval(beat));
        ws.send(JSON.stringify({ type: "ready" }));
      });
    }).catch(() => socket.destroy());
  });
}
