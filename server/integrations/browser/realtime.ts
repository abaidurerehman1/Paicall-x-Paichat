/**
 * The live sign-in window's socket: ws://<host>/ws/integrations/live-login?token=<access token>&session=<id>.
 *   server → browser  {type:"frame", data (base64 JPEG), width, height} · {type:"notice", message} · {type:"closed", reason}
 *   browser → server  {type:"click", x, y} (fractions of the frame) · {type:"type", text} · {type:"key", key} · {type:"scroll", dy}
 * Same token as the API; the window must belong to the signed-in account (./live-login.ts).
 * On a slow connection frames are not queued up: while the socket is still sending, only the newest frame waits.
 */
import type { IncomingMessage, Server } from "http";
import type { Duplex } from "stream";
import jwt from "jsonwebtoken";
import { WebSocket, WebSocketServer } from "ws";
import { JWT_SECRET } from "../../utils/jwt-secret";
import { applyLiveInput, parseLiveInput, watchLiveLogin, type LiveMessage } from "./live-login";

const PATH = "/ws/integrations/live-login";
/** Bytes still being sent above which a new frame waits (and replaces any frame already waiting). */
const MAX_BUFFERED = 256 * 1024;
const RETRY_MS = 50;

type Socket = Pick<WebSocket, "readyState" | "bufferedAmount" | "send" | "close">;

/** Sends live messages to one socket; frames the connection can't keep up with are skipped (the newest one wins). */
export function liveSender(ws: Socket): { send: (m: LiveMessage) => void; stop: () => void } {
  let waiting: LiveMessage | null = null;
  let timer: NodeJS.Timeout | null = null;
  const open = () => ws.readyState === WebSocket.OPEN;
  const flush = () => {
    timer = null;
    if (!waiting || !open()) return;
    if (ws.bufferedAmount > MAX_BUFFERED) {
      timer = setTimeout(flush, RETRY_MS);
      return;
    }
    ws.send(JSON.stringify(waiting));
    waiting = null;
  };
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    waiting = null;
  };
  return {
    send(m) {
      if (m.type === "frame") {
        waiting = m;
        if (!timer) flush();
        return;
      }
      if (m.type === "closed") stop(); // a frame still waiting is out of date
      if (open()) ws.send(JSON.stringify(m));
      if (m.type === "closed") ws.close();
    },
    stop,
  };
}

function userOf(token: string): string | null {
  try {
    const d = jwt.verify(token, JWT_SECRET) as { userId?: string };
    return typeof d?.userId === "string" ? d.userId : null;
  } catch {
    return null;
  }
}

export function setupLiveLoginRealtime(httpServer: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });

  httpServer.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== PATH) return; // other handlers own other paths
    const userId = userOf(url.searchParams.get("token") ?? "");
    const sessionId = url.searchParams.get("session") ?? "";
    if (!userId || !sessionId) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      const sender = liveSender(ws);
      const send = sender.send;
      let stop: () => void;
      try {
        stop = watchLiveLogin(sessionId, userId, send);
      } catch {
        send({ type: "closed", reason: "error" });
        return;
      }
      ws.on("message", (raw) => {
        let input = null;
        try { input = parseLiveInput(JSON.parse(String(raw))); } catch { /* not JSON */ }
        if (input) void applyLiveInput(sessionId, userId, input).catch(() => {});
      });
      ws.on("close", () => {
        sender.stop();
        stop();
      });
    });
  });
}
